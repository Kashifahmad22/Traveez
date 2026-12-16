/**
 * ENG-1-BE catalogue record scope (D-074; EMPLOYEE_ACCESS §4.3, §4.5). Every hotel and vehicle read,
 * write and list decision goes through this service, built from the same access-core helpers as the
 * supplier directory (SUP-1). Hotels use the `hotels.*` keys, vehicles the `transport.*` keys.
 *
 * - Lists are ANDed with the organisation and the record scope of the key in use (`own` = owner or
 *   creator, `department` adds the caller's departments, `all` is every record).
 * - Hotels (`hotels.*`) honour `assigned`: a hotel with an ACTIVE ResourceAssignment (resourceType
 *   HOTEL) to the caller is visible at that scope and above (SUP-2-BE, AC-08). The lookups go through
 *   `hotelListWhere` / `hotelCanAccess`, which load the assignments with one indexed query.
 * - Vehicles (`transport.*`) have no assignments (there is no VEHICLE resource type): `assigned`
 *   behaves as `own` there, through `listWhere` / `canAccess`.
 * - A supplier may be linked only when it is of the module's category (HOTEL for hotels, TRANSPORT
 *   for vehicles), in the same organisation, not archived, and visible to the caller under the
 *   module's `view` scope. Every reason is the same refusal, so nothing about the supplier is disclosed.
 */
import { Inject, Injectable } from "@nestjs/common";
import {
  scopeRank,
  SUPPLIER_FAMILY_CATEGORIES,
  SUPPLIER_NOT_AVAILABLE,
  type PermissionKey,
  type SupplierCategory,
  type SupplierFamily,
} from "@ghar/contracts";
import { canAccessRecord, scopeOf, scopeWhere, type Principal } from "../access/access-core";
import { AssignmentLookupService } from "../access/assignment-lookup.service";
import { InvalidInputException } from "../access/exceptions";

/** The one refusal for every reason a supplier cannot be linked (400 on `supplierId`). */
export function supplierNotAvailable(): InvalidInputException {
  return new InvalidInputException([
    {
      path: "supplierId",
      code: SUPPLIER_NOT_AVAILABLE,
      message: "This supplier is not available for this record",
    },
  ]);
}

export type CatalogKind = "hotel" | "vehicle";

const MODULE: Record<CatalogKind, "hotels" | "transport"> = {
  hotel: "hotels",
  vehicle: "transport",
};

/** The supplier family a catalogue kind links to (its supplier category set). */
const SUPPLIER_FAMILY: Record<CatalogKind, SupplierFamily> = {
  hotel: "hotel",
  vehicle: "transport",
};

/** The permission key of one action on a catalogue kind, e.g. `hotels.edit`, `transport.delete`. */
export function catalogKey(kind: CatalogKind, action: "view" | "edit" | "delete"): PermissionKey {
  return `${MODULE[kind]}.${action}` as PermissionKey;
}

/** The fields record scope is decided on. */
export interface CatalogScopeFields {
  organizationId: string;
  ownerId: string;
  createdById: string;
  departmentId: string | null;
}

/** A supplier as the link check sees it. */
export interface LinkableSupplier extends CatalogScopeFields {
  category: SupplierCategory;
  archivedAt: Date | null;
}

@Injectable()
export class CatalogAccessService {
  constructor(
    @Inject(AssignmentLookupService) private readonly assignments: AssignmentLookupService,
  ) {}

  /**
   * Hotel list filter for `key` (hotels.view/edit/delete): organisation, record scope and, at scope
   * `assigned` or wider, the hotels actively assigned to the caller. AND it with the caller's filters.
   */
  async hotelListWhere<T>(p: Principal, key: PermissionKey): Promise<T> {
    const s = scopeOf(p, key);
    const assigned =
      s !== undefined && s !== "all" && scopeRank(s) >= scopeRank("assigned")
        ? await this.assignments.assignedResourceIds(p, "HOTEL")
        : [];
    return scopeWhere(p, key, assigned) as T;
  }

  /** Record-level check for one hotel (organisation, then scope incl. its active assignments). */
  async hotelCanAccess(p: Principal, key: PermissionKey, h: CatalogScopeFields & { id: string }) {
    if (h.organizationId !== p.organizationId) return false;
    const s = scopeOf(p, key);
    if (s === undefined) return false;
    const assignees =
      s !== "all" && scopeRank(s) >= scopeRank("assigned")
        ? await this.assignments.activeAssigneeIds(h.organizationId, "HOTEL", h.id)
        : [];
    return canAccessRecord(p, key, {
      organizationId: h.organizationId,
      ownerId: h.ownerId,
      createdById: h.createdById,
      departmentId: h.departmentId,
      activeAssigneeIds: assignees,
    });
  }

  /**
   * Organisation and record-scope filter for `key` on the catalogue kind. AND it with the caller's
   * own filters; filters can only narrow the result.
   */
  listWhere<T>(p: Principal, key: PermissionKey): T {
    return scopeWhere(p, key) as T;
  }

  /** Record-level check for one row (organisation, then scope). Out of scope → false. */
  canAccess(p: Principal, key: PermissionKey, r: CatalogScopeFields): boolean {
    if (r.organizationId !== p.organizationId) return false;
    if (scopeOf(p, key) === undefined) return false;
    return canAccessRecord(p, key, {
      organizationId: r.organizationId,
      ownerId: r.ownerId,
      createdById: r.createdById,
      departmentId: r.departmentId,
      activeAssigneeIds: [],
    });
  }

  /** True when the caller may link `s` to a catalogue record of `kind`. Every refusal is `false`. */
  linkableSupplier(p: Principal, kind: CatalogKind, s: LinkableSupplier | null): boolean {
    if (s === null) return false;
    const allowed: readonly string[] = SUPPLIER_FAMILY_CATEGORIES[SUPPLIER_FAMILY[kind]];
    if (!allowed.includes(s.category)) return false;
    if (s.archivedAt !== null) return false;
    return this.canAccess(p, catalogKey(kind, "view"), s);
  }
}
