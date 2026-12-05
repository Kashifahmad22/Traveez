/**
 * Record scope for EMPLOYEE records (orchestrator-owned). An employee "owns" their own profile and
 * belongs to their primary department; there are no employee assignments.
 *   own / assigned → only themselves · department → themselves + employees whose PRIMARY department is
 *   one of the caller's departments · all → whole organisation.
 * Lists use employeeScopeWhere(); single lookups use canAccessEmployee(). Both apply identical rules.
 */
import type { PermissionKey } from "@ghar/contracts";
import { canAccessRecord, type Principal, scopeFilter } from "./access-core";

export function employeeScopeWhere(p: Principal, key: PermissionKey): Record<string, unknown> {
  const org = { organizationId: p.organizationId };
  const f = scopeFilter(p, key);
  if (f.kind === "all") return org;
  if (f.kind === "none") return { ...org, id: { in: [] } };
  const or: Record<string, unknown>[] = [{ id: p.employeeId }];
  if (f.departmentIds.length > 0) or.push({ primaryDepartmentId: { in: [...f.departmentIds] } });
  return { ...org, OR: or };
}

export function canAccessEmployee(
  p: Principal,
  key: PermissionKey,
  e: { id: string; organizationId: string; primaryDepartmentId: string | null },
): boolean {
  return canAccessRecord(p, key, {
    organizationId: e.organizationId,
    ownerId: e.id,
    createdById: null,
    departmentId: e.primaryDepartmentId,
    activeAssigneeIds: [],
  });
}
