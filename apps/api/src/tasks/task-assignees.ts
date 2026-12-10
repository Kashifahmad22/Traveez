/**
 * Who may hold a task (CRM-5-BE, D-049/D-050/D-081 (3)). Shared by the assignee pickers and by the
 * server-side checks of POST /tasks and the reassignment, so a picker never offers someone a write
 * would refuse.
 *
 * - Candidates: ACTIVE employees of the organisation who hold `followups.view` (or are the
 *   organisation owner); below `followups.assign` scope all, the primary department must be one of
 *   the caller's departments.
 * - Assignee check: an unknown, foreign or out-of-department employee is 404 (as for owner
 *   transfers); an inactive one, or one without `followups.view`, or one who cannot see the linked
 *   record, is 422 `assignee_cannot_see_record`. The assignee is read from the database, so the
 *   check uses their current grants and their current record scope.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { OwnerCandidate, OwnerCandidateQuery, PermissionKey, Scope } from "@ghar/contracts";
import { scopeOf, type Principal } from "../access/access-core";
import { BusinessRuleException } from "../access/exceptions";
import {
  CustomerAccessService,
  type CustomerScopeFields,
} from "../customers/customer-access.service";
import { EnquiryAccessService, type EnquiryScopeFields } from "../enquiries/enquiry-access.service";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";

/** The linked record the assignee must see (the customer, or the enquiry). */
export interface TaskLinkFields {
  customer?: CustomerScopeFields | undefined;
  enquiry?: EnquiryScopeFields | undefined;
}

export function eligibleTaskAssigneeWhere(p: Principal): Prisma.EmployeeWhereInput {
  const assignAll = scopeOf(p, "followups.assign") === "all";
  return {
    organizationId: p.organizationId,
    user: { status: "ACTIVE" },
    OR: [
      { permissions: { some: { module: "followups", action: "view" } } },
      { user: { ownedOrganization: { is: { id: p.organizationId } } } },
    ],
    ...(assignAll ? {} : { primaryDepartmentId: { in: [...p.departmentIds] } }),
  };
}

/** The select a target employee's principal is built from (grants, departments, owner flag). */
export const ASSIGNEE_PRINCIPAL_SELECT = {
  id: true,
  primaryDepartmentId: true,
  user: { select: { id: true, status: true, ownedOrganization: { select: { id: true } } } },
  memberships: { select: { departmentId: true } },
  permissions: { select: { module: true, action: true, scope: true } },
} satisfies Prisma.EmployeeSelect;

/**
 * The record-scope principal of an employee, built from ASSIGNEE_PRINCIPAL_SELECT. Scope checks only:
 * no sensitive keys, discounts or session data are read for an assignee.
 */
export function assigneePrincipalOf(
  organizationId: string,
  e: Prisma.EmployeeGetPayload<{ select: typeof ASSIGNEE_PRINCIPAL_SELECT }>,
): Principal {
  return {
    userId: e.user.id,
    employeeId: e.id,
    organizationId,
    isOwner: e.user.ownedOrganization?.id === organizationId,
    departmentIds: e.memberships.map((m) => m.departmentId),
    grants: new Map<PermissionKey, Scope>(
      e.permissions.map((g) => [`${g.module}.${g.action}` as PermissionKey, g.scope as Scope]),
    ),
    sensitive: new Set(),
    maxDiscountBps: 0,
    permissionsVersion: 0,
  };
}

export interface ValidatedAssignee {
  employeeId: string;
  primaryDepartmentId: string | null;
}

export const ASSIGNEE_CANNOT_SEE = "assignee_cannot_see_record";

@Injectable()
export class TaskAssigneesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CustomerAccessService) private readonly customers: CustomerAccessService,
    @Inject(EnquiryAccessService) private readonly enquiries: EnquiryAccessService,
  ) {}

  /** The employees the caller may hand a task to (page + optional name search, no grants shown). */
  async candidates(
    p: Principal,
    q: OwnerCandidateQuery,
  ): Promise<{ items: OwnerCandidate[]; page: number; pageSize: number; total: number }> {
    const where: Prisma.EmployeeWhereInput = {
      AND: [
        eligibleTaskAssigneeWhere(p),
        { id: { not: p.employeeId } },
        ...(q.q !== undefined ? [{ name: { contains: q.q, mode: "insensitive" as const } }] : []),
      ],
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.employee.count({ where }),
      this.prisma.employee.findMany({
        where,
        select: { id: true, name: true, primaryDepartment: { select: { name: true } } },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map((r) => ({
        employeeId: r.id,
        name: r.name,
        departmentName: r.primaryDepartment?.name ?? null,
      })),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  /**
   * Validates `assigneeId` for a task linked to `link`, inside the caller's transaction when given
   * (reassignment locks the task first). Throws 404 or 422 as documented above.
   */
  async validate(
    p: Principal,
    assigneeId: string,
    link: TaskLinkFields,
    tx?: Tx,
  ): Promise<ValidatedAssignee> {
    const db = tx ?? this.prisma;
    const e = await db.employee.findFirst({
      where: { id: assigneeId, organizationId: p.organizationId },
      select: ASSIGNEE_PRINCIPAL_SELECT,
    });
    if (!e) throw new NotFoundException();

    // The caller's department rule first, so an out-of-department employee is 404 whatever else holds.
    const assignAll = scopeOf(p, "followups.assign") === "all";
    if (!p.isOwner && !assignAll) {
      if (e.primaryDepartmentId === null || !p.departmentIds.includes(e.primaryDepartmentId)) {
        throw new NotFoundException();
      }
    }

    const isOwner = e.user.ownedOrganization?.id === p.organizationId;
    const holdsView =
      isOwner || e.permissions.some((g) => g.module === "followups" && g.action === "view");
    if (e.user.status !== "ACTIVE" || !holdsView) throw cannotSee();

    // The assignee's own record scope decides whether they can see the linked record.
    const assignee = assigneePrincipalOf(p.organizationId, e);
    if (
      link.customer &&
      !(await this.customers.canAccess(assignee, "customers.view", link.customer))
    ) {
      throw cannotSee();
    }
    if (
      link.enquiry &&
      !(await this.enquiries.canAccess(assignee, "enquiries.view", link.enquiry))
    ) {
      throw cannotSee();
    }
    return { employeeId: e.id, primaryDepartmentId: e.primaryDepartmentId };
  }
}

function cannotSee(): BusinessRuleException {
  return new BusinessRuleException([
    {
      path: "assigneeId",
      code: ASSIGNEE_CANNOT_SEE,
      message: "This employee cannot see the record the task is linked to",
    },
  ]);
}
