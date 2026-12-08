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
 * supplier of the organisation. SUP-1 has no supplier assignments, so `assigned` behaves as `own`
 * (no ResourceAssignment lookup). Missing, foreign-organisation, other-family and out-of-scope
 * suppliers all answer the same NotFoundException.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  SUPPLIER_FAMILY_CATEGORIES,
  SUPPLIER_FAMILY_MODULE,
  type PermissionKey,
  type SupplierCategory,
  type SupplierFamily,
} from "@ghar/contracts";
import { canAccessRecord, scopeOf, scopeWhere, type Principal } from "../access/access-core";
import { PrismaService } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";

/** The fields record scope is decided on. */
export interface SupplierScopeFields {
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

@Injectable()
export class SupplierAccessService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Organisation, family and record-scope filter for `key`. AND it with the caller's own filters. */
  listWhere(p: Principal, family: SupplierFamily, key: PermissionKey): Prisma.SupplierWhereInput {
    return {
      AND: [
        scopeWhere(p, key) as Prisma.SupplierWhereInput,
        { category: { in: [...familyCategories(family)] } },
      ],
    };
  }

  /** Record-level check for one supplier (organisation, family category, then scope). */
  canAccess(
    p: Principal,
    family: SupplierFamily,
    key: PermissionKey,
    s: SupplierScopeFields & { category: SupplierCategory },
  ): boolean {
    if (s.organizationId !== p.organizationId) return false;
    if (!familyCategories(family).includes(s.category)) return false;
    if (scopeOf(p, key) === undefined) return false;
    return canAccessRecord(p, key, {
      organizationId: s.organizationId,
      ownerId: s.ownerId,
      createdById: s.createdById,
      departmentId: s.departmentId,
      activeAssigneeIds: [],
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
    if (!row || !this.canAccess(p, family, key, row)) throw new NotFoundException();
    return row;
  }
}
