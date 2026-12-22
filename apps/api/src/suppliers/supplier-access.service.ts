/**
 * SUP-1-BE supplier record scope (D-027, D-056; EMPLOYEE_ACCESS §4.3, §4.5). Every supplier read,
 * write and list decision goes through this service. Each query is built from three filters, ANDed:
 *
 * 1. organisation (scopeWhere),
 * 2. the route family's categories (SUPPLIER_FAMILY_CATEGORIES): HOTEL on /hotel-suppliers only,
 *    TRANSPORT on /transport/vendors only, the rest on /suppliers only,
 * 3. record scope of the key in use (`<module>.view` reads, `.edit`, `.delete`, `.approve`).
 *
 * Scope: `own` = owner or creator; `department` adds the departments of the caller; `all` is every
 * supplier of the organisation. `assigned` and wider also honour ResourceAssignment: on the TRANSPORT
 * family (/transport/vendors) a vendor actively assigned to the caller (resourceType TRANSPORT_VENDOR)
 * is visible (SUP-3-BE). The HOTEL family keeps its SUP-1 behaviour (`assigned` behaves as `own`).
 * Missing, foreign-organisation, other-family and out-of-scope suppliers all answer the same
 * NotFoundException.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  scopeRank,
  SUPPLIER_FAMILY_CATEGORIES,
  SUPPLIER_FAMILY_MODULE,
  type PermissionKey,
  type SupplierCategory,
  type SupplierFamily,
} from "@ghar/contracts";
import { canAccessRecord, scopeOf, scopeWhere, type Principal } from "../access/access-core";
import { AssignmentLookupService } from "../access/assignment-lookup.service";
import { PrismaService } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";

/** The fields record scope is decided on. */
export interface SupplierScopeFields {
  id: string;
  organizationId: string;
  ownerId: string;
  createdById: string;
  departmentId: string | null;
}

export const SUPPLIER_ROW_INCLUDE = {
  owner: { select: { id: true, name: true } },
  gstVerifiedBy: { select: { id: true, name: true } },
} satisfies Prisma.SupplierInclude;

export type SupplierRow = Prisma.SupplierGetPayload<{ include: typeof SUPPLIER_ROW_INCLUDE }>;

/** The permission key a family's module uses for an action, e.g. `hotels.edit` for hotel suppliers. */
export function familyKey(family: SupplierFamily, action: "view" | "edit" | "delete" | "approve") {
  return `${SUPPLIER_FAMILY_MODULE[family]}.${action}` as PermissionKey;
}

/** The categories a route family serves (`category IN (...)` in every query). */
export function familyCategories(family: SupplierFamily): readonly SupplierCategory[] {
  return SUPPLIER_FAMILY_CATEGORIES[family];
}

/** The assignment resource type a family's vendors are assigned by (none for HOTEL, SUP-1 scope). */
const FAMILY_ASSIGNMENT: Partial<Record<SupplierFamily, "TRANSPORT_VENDOR">> = {
  transport: "TRANSPORT_VENDOR",
};

@Injectable()
export class SupplierAccessService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AssignmentLookupService) private readonly assignments: AssignmentLookupService,
  ) {}

  /** True when `key`'s scope reaches the family's assignments (`assigned` or wider). */
  private reachesAssignments(p: Principal, family: SupplierFamily, key: PermissionKey): boolean {
    const s = scopeOf(p, key);
    return (
      FAMILY_ASSIGNMENT[family] !== undefined &&
      s !== undefined &&
      s !== "all" &&
      scopeRank(s) >= scopeRank("assigned")
    );
  }

  /** Organisation, family and record-scope filter for `key`. AND it with the caller's own filters. */
  async listWhere(
    p: Principal,
    family: SupplierFamily,
    key: PermissionKey,
  ): Promise<Prisma.SupplierWhereInput> {
    const type = FAMILY_ASSIGNMENT[family];
    const assigned =
      type !== undefined && this.reachesAssignments(p, family, key)
        ? await this.assignments.assignedResourceIds(p, type)
        : [];
    return {
      AND: [
        scopeWhere(p, key, assigned) as Prisma.SupplierWhereInput,
        { category: { in: [...familyCategories(family)] } },
      ],
    };
  }

  /** Record-level check for one supplier (organisation, family category, then scope, assignments). */
  async canAccess(
    p: Principal,
    family: SupplierFamily,
    key: PermissionKey,
    s: SupplierScopeFields & { category: SupplierCategory },
  ): Promise<boolean> {
    if (s.organizationId !== p.organizationId) return false;
    if (!familyCategories(family).includes(s.category)) return false;
    if (scopeOf(p, key) === undefined) return false;
    const type = FAMILY_ASSIGNMENT[family];
    const assignees =
      type !== undefined && this.reachesAssignments(p, family, key)
        ? await this.assignments.activeAssigneeIds(s.organizationId, type, s.id)
        : [];
    return canAccessRecord(p, key, {
      organizationId: s.organizationId,
      ownerId: s.ownerId,
      createdById: s.createdById,
      departmentId: s.departmentId,
      activeAssigneeIds: assignees,
    });
  }

  /** Loads one supplier the caller may act on with `key` in this family; otherwise 404. */
  async loadScoped(
    p: Principal,
    family: SupplierFamily,
    key: PermissionKey,
    id: string,
  ): Promise<SupplierRow> {
    const row = await this.prisma.supplier.findFirst({
      where: {
        id,
        organizationId: p.organizationId,
        category: { in: [...familyCategories(family)] },
      },
      include: SUPPLIER_ROW_INCLUDE,
    });
    if (!row || !(await this.canAccess(p, family, key, row))) throw new NotFoundException();
    return row;
  }
}
