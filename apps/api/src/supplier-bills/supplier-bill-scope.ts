/**
 * Record scope of supplier bills (FIN-008-BE, D-091; EMPLOYEE_ACCESS §4.3). A bill is scoped to its creator
 * (the owner) and the creator's primary department (`ownerDepartmentId`), with no assignees, for the route's
 * finance key. Built on the shared scope filter of access-core, so the list and the single-record check apply
 * the same rule. Missing, foreign and out-of-scope bills all produce the same 404 in the service.
 */
import type { PermissionKey } from "@ghar/contracts";
import { canAccessRecord, type Principal, scopeFilter } from "../access/access-core";
import type { Prisma } from "../generated/prisma/client";

/** The bill of the caller's organisation inside the caller's `key` scope, as a Prisma filter. */
export function billScopeWhere(p: Principal, key: PermissionKey): Prisma.SupplierBillWhereInput {
  const org = { organizationId: p.organizationId };
  const f = scopeFilter(p, key);
  if (f.kind === "all") return org;
  if (f.kind === "none") return { ...org, id: { in: [] } };
  const or: Prisma.SupplierBillWhereInput[] = [{ createdById: f.employeeId }];
  if (f.departmentIds.length > 0) or.push({ ownerDepartmentId: { in: [...f.departmentIds] } });
  return { ...org, OR: or };
}

/** Record-level check of one bill for the caller's `key` scope (false when the key is not granted). */
export function billInScope(
  p: Principal,
  key: PermissionKey,
  bill: { organizationId: string; createdById: string; ownerDepartmentId: string | null },
): boolean {
  return canAccessRecord(p, key, {
    organizationId: bill.organizationId,
    ownerId: bill.createdById,
    createdById: bill.createdById,
    departmentId: bill.ownerDepartmentId,
    activeAssigneeIds: [],
  });
}
