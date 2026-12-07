/**
 * Who may own a customer, as one database filter (orchestrator-owned; D-050, D-064, D-067). Used by
 * the owner pickers (GET /customers/:id/transfer-candidates, GET /customers/owner-candidates) AND by
 * the server-side check of POST /customers (ownerEmployeeId) and POST /customers/:id/owner, so a
 * picker can never offer someone the write would refuse, and the write never trusts the picker.
 *
 * Eligible: an employee of the caller's organisation whose user is ACTIVE and who holds
 * customers.view at any scope (or is the organisation owner). Below customers.assign scope all, their
 * primary department must be one of the caller's departments (D-050 (4)).
 */
import { type Principal, scopeOf } from "../access/access-core";
import type { Prisma } from "../generated/prisma/client";

export function eligibleOwnerWhere(p: Principal): Prisma.EmployeeWhereInput {
  const assignAll = scopeOf(p, "customers.assign") === "all";
  return {
    organizationId: p.organizationId,
    user: { status: "ACTIVE" },
    OR: [
      { permissions: { some: { module: "customers", action: "view" } } },
      { user: { ownedOrganization: { is: { id: p.organizationId } } } },
    ],
    ...(assignAll ? {} : { primaryDepartmentId: { in: [...p.departmentIds] } }),
  };
}
