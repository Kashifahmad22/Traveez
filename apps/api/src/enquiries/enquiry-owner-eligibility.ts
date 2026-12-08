/**
 * Who may own an enquiry (CRM-4-BE; the enquiry twin of customers/owner-eligibility.ts, D-050, D-067).
 * Used by the owner pickers and by the server-side check of POST /enquiries (ownerEmployeeId) and
 * POST /enquiries/:id/owner, so a picker never offers someone the write would refuse.
 *
 * Eligible: an employee of the caller's organisation whose user is ACTIVE and who holds
 * enquiries.view at any scope (or is the organisation owner). Below enquiries.assign scope all, the
 * primary department must be one of the caller's departments.
 */
import { type Principal, scopeOf } from "../access/access-core";
import type { Prisma } from "../generated/prisma/client";

export function eligibleEnquiryOwnerWhere(p: Principal): Prisma.EmployeeWhereInput {
  const assignAll = scopeOf(p, "enquiries.assign") === "all";
  return {
    organizationId: p.organizationId,
    user: { status: "ACTIVE" },
    OR: [
      { permissions: { some: { module: "enquiries", action: "view" } } },
      { user: { ownedOrganization: { is: { id: p.organizationId } } } },
    ],
    ...(assignAll ? {} : { primaryDepartmentId: { in: [...p.departmentIds] } }),
  };
}
