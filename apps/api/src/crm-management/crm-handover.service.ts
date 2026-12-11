/**
 * CRM-6 leaver handover (D-083; EMPLOYEE_ACCESS §9, the reassignment wizard). Orchestrator-owned rules,
 * see the header of packages/contracts/src/crm-management.ts.
 *
 * - The source employee must be inside the caller's employees.view scope (404 otherwise), in any status.
 * - Each requested type needs its `<module>.assign` key at scope all (403), checked for every type before
 *   anything else is decided.
 * - One target per type: ACTIVE, not the source, and holding the type's view key (or the organisation
 *   owner). Anything else is 422 handover_target_invalid with the type as the path. A non-owner never
 *   hands over to themselves (D-050: 403).
 * - One transaction, in the order customers → enquiries → tasks. Every moved record is locked, versioned,
 *   audited and put on the timeline exactly like a single transfer (CUSTOMER_OWNER_CHANGED /
 *   ENQUIRY_OWNER_CHANGED / TASK_REASSIGNED with the reason; customer.owner_changed, enquiry.owner_changed,
 *   task.reassigned events). A task whose linked customer or enquiry the target cannot see fails the
 *   whole handover with 422 assignee_cannot_see_record (nothing is written).
 * - Tasks: every OPEN task assigned to the source, of any type. A private task moves and stays private.
 *   Customers and enquiries move archived or closed, too. The department of a moved customer or enquiry is
 *   the target's primary department (as a single transfer).
 * - One CRM_HANDOVER_COMPLETED audit row on the source employee with the counts, also when nothing moved.
 */
import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import {
  crmHandoverPreviewSchema,
  crmHandoverResultSchema,
  HANDOVER_TARGET_PERMISSIONS,
  HANDOVER_TYPE_PERMISSIONS,
  HANDOVER_TYPES,
  type CrmHandoverPreview,
  type CrmHandoverRequest,
  type CrmHandoverResult,
  type HandoverType,
} from "@ghar/contracts";
import { scopeOf, type Principal } from "../access/access-core";
import { BusinessRuleException, PermissionDeniedException } from "../access/exceptions";
import { ActivityWriter } from "../activity/activity-writer";
import { AuditService } from "../audit/audit.service";
import { PrismaService, type Tx } from "../db/prisma.service";
import { CustomerAccessService } from "../customers/customer-access.service";
import { eligibleOwnerWhere } from "../customers/owner-eligibility";
import { EmployeesService, type Meta } from "../employees/employees.service";
import { EnquiryAccessService } from "../enquiries/enquiry-access.service";
import { eligibleEnquiryOwnerWhere } from "../enquiries/enquiry-owner-eligibility";
import type { Prisma } from "../generated/prisma/client";
import {
  ASSIGNEE_CANNOT_SEE,
  ASSIGNEE_PRINCIPAL_SELECT,
  assigneePrincipalOf,
  eligibleTaskAssigneeWhere,
} from "../tasks/task-assignees";

/** A validated target: its id, its primary department and its record-scope principal. */
interface Target {
  id: string;
  primaryDepartmentId: string | null;
  principal: Principal;
}

/** Whether the caller may move this type (its assign key at scope all). */
function movable(p: Principal, type: HandoverType): boolean {
  return scopeOf(p, HANDOVER_TYPE_PERMISSIONS[type]) === "all";
}

/** The target rule of a type: ACTIVE, holding the type's view key (or the organisation owner). */
function eligibleTargetWhere(p: Principal, type: HandoverType): Prisma.EmployeeWhereInput {
  if (type === "customers") return eligibleOwnerWhere(p);
  if (type === "enquiries") return eligibleEnquiryOwnerWhere(p);
  return eligibleTaskAssigneeWhere(p);
}

function handoverInvalid(type: HandoverType): BusinessRuleException {
  return new BusinessRuleException([
    {
      path: type,
      code: "handover_target_invalid",
      message: `The target cannot receive ${type}: ACTIVE, not the leaver, and ${HANDOVER_TARGET_PERMISSIONS[type]} is needed`,
    },
  ]);
}

function cannotSeeRecord(): BusinessRuleException {
  return new BusinessRuleException([
    {
      path: "tasks",
      code: ASSIGNEE_CANNOT_SEE,
      message: "The target cannot see the customer or enquiry a task is linked to",
    },
  ]);
}

@Injectable()
export class CrmHandoverService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(EmployeesService) private readonly employees: EmployeesService,
    @Inject(CustomerAccessService) private readonly customers: CustomerAccessService,
    @Inject(EnquiryAccessService) private readonly enquiries: EnquiryAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ActivityWriter) private readonly activity: ActivityWriter,
  ) {}

  /** GET /employees/:id/crm-handover: what would move, for the types the caller may move. */
  async preview(p: Principal, employeeId: string): Promise<CrmHandoverPreview> {
    const source = await this.employees.loadScoped(p, "employees.view", employeeId);
    const organizationId = p.organizationId;
    const out: CrmHandoverPreview = { employeeId: source.id };
    if (movable(p, "customers")) {
      const count = await this.prisma.customer.count({
        where: { organizationId, ownerId: source.id },
      });
      out.customers = { count };
    }
    if (movable(p, "enquiries")) {
      const count = await this.prisma.enquiry.count({
        where: { organizationId, ownerId: source.id },
      });
      out.enquiries = { count };
    }
    if (movable(p, "tasks")) {
      const count = await this.prisma.task.count({
        where: { organizationId, assigneeId: source.id, status: "OPEN" },
      });
      out.tasks = { count };
    }
    return crmHandoverPreviewSchema.parse(out);
  }

  /** POST /employees/:id/crm-handover: moves everything of the requested types in one transaction. */
  async handover(
    p: Principal,
    employeeId: string,
    b: CrmHandoverRequest,
    meta: Meta,
  ): Promise<CrmHandoverResult> {
    const source = await this.employees.loadScoped(p, "employees.view", employeeId);
    const requested = HANDOVER_TYPES.flatMap((type) => {
      const target = b[type];
      return target === undefined ? [] : [{ type, toEmployeeId: target.toEmployeeId }];
    });
    for (const { type } of requested) {
      const key = HANDOVER_TYPE_PERMISSIONS[type];
      if (scopeOf(p, key) !== "all") throw new PermissionDeniedException(key);
    }

    const targets = new Map<HandoverType, Target>();
    for (const { type, toEmployeeId } of requested) {
      // D-050: a non-owner never hands records over to themselves.
      if (!p.isOwner && toEmployeeId === p.employeeId) throw new ForbiddenException();
      targets.set(type, await this.target(p, source.id, type, toEmployeeId));
    }

    const moved = await this.prisma.$transaction(
      async (tx) => {
        const counts: Partial<Record<HandoverType, number>> = {};
        const summary: Record<string, Prisma.InputJsonValue> = {};
        // Customers first: the task visibility check below reads the owners as they are after this step.
        const customers = targets.get("customers");
        if (customers) {
          counts.customers = await this.moveCustomers(tx, p, source.id, customers, b.reason, meta);
          summary.customers = { toEmployeeId: customers.id, moved: counts.customers };
        }
        const enquiries = targets.get("enquiries");
        if (enquiries) {
          counts.enquiries = await this.moveEnquiries(tx, p, source.id, enquiries, b.reason, meta);
          summary.enquiries = { toEmployeeId: enquiries.id, moved: counts.enquiries };
        }
        const tasks = targets.get("tasks");
        if (tasks) {
          counts.tasks = await this.moveTasks(tx, p, source.id, tasks, b.reason, meta);
          summary.tasks = { toEmployeeId: tasks.id, moved: counts.tasks };
        }
        await this.audit.record(tx, {
          organizationId: p.organizationId,
          actorUserId: p.userId,
          actorIp: meta.ip,
          requestId: meta.requestId,
          action: "CRM_HANDOVER_COMPLETED",
          entityType: "Employee",
          entityId: source.id,
          after: summary,
          reason: b.reason,
        });
        return counts;
      },
      { timeout: 60_000 },
    );
    const result: CrmHandoverResult = {};
    if (moved.customers !== undefined) result.customers = { moved: moved.customers };
    if (moved.enquiries !== undefined) result.enquiries = { moved: moved.enquiries };
    if (moved.tasks !== undefined) result.tasks = { moved: moved.tasks };
    return crmHandoverResultSchema.parse(result);
  }

  /** The target of one type, or 422 handover_target_invalid (unknown, foreign, the leaver, ineligible). */
  private async target(
    p: Principal,
    sourceId: string,
    type: HandoverType,
    employeeId: string,
  ): Promise<Target> {
    const e = await this.prisma.employee.findFirst({
      where: {
        AND: [{ id: employeeId }, { id: { not: sourceId } }, eligibleTargetWhere(p, type)],
      },
      select: ASSIGNEE_PRINCIPAL_SELECT,
    });
    if (!e) throw handoverInvalid(type);
    return {
      id: e.id,
      primaryDepartmentId: e.primaryDepartmentId,
      principal: assigneePrincipalOf(p.organizationId, e),
    };
  }

  private async moveCustomers(
    tx: Tx,
    p: Principal,
    fromId: string,
    to: Target,
    reason: string,
    meta: Meta,
  ): Promise<number> {
    const organizationId = p.organizationId;
    await tx.$queryRaw`SELECT "id" FROM "Customer"
       WHERE "organizationId" = ${organizationId}::uuid AND "ownerId" = ${fromId}::uuid
       ORDER BY "id" FOR UPDATE`;
    const rows = await tx.customer.findMany({
      where: { organizationId, ownerId: fromId },
      select: { id: true, departmentId: true },
      orderBy: { id: "asc" },
    });
    for (const row of rows) {
      await tx.customer.update({
        where: { id: row.id },
        data: {
          ownerId: to.id,
          departmentId: to.primaryDepartmentId,
          version: { increment: 1 },
        },
      });
      await this.audit.record(tx, {
        organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "CUSTOMER_OWNER_CHANGED",
        entityType: "Customer",
        entityId: row.id,
        before: { ownerId: fromId, departmentId: row.departmentId },
        after: { ownerId: to.id, departmentId: to.primaryDepartmentId },
        reason,
      });
      await this.activity.record(tx, {
        organizationId,
        customerId: row.id,
        actorId: p.employeeId,
        type: "customer.owner_changed",
        payload: { fromEmployeeId: fromId, toEmployeeId: to.id },
      });
    }
    return rows.length;
  }

  private async moveEnquiries(
    tx: Tx,
    p: Principal,
    fromId: string,
    to: Target,
    reason: string,
    meta: Meta,
  ): Promise<number> {
    const organizationId = p.organizationId;
    await tx.$queryRaw`SELECT "id" FROM "Enquiry"
       WHERE "organizationId" = ${organizationId}::uuid AND "ownerId" = ${fromId}::uuid
       ORDER BY "id" FOR UPDATE`;
    const rows = await tx.enquiry.findMany({
      where: { organizationId, ownerId: fromId },
      select: { id: true, customerId: true, departmentId: true },
      orderBy: { id: "asc" },
    });
    for (const row of rows) {
      await tx.enquiry.update({
        where: { id: row.id },
        data: {
          ownerId: to.id,
          departmentId: to.primaryDepartmentId,
          version: { increment: 1 },
        },
      });
      await this.audit.record(tx, {
        organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "ENQUIRY_OWNER_CHANGED",
        entityType: "Enquiry",
        entityId: row.id,
        before: { ownerId: fromId, departmentId: row.departmentId },
        after: { ownerId: to.id, departmentId: to.primaryDepartmentId },
        reason,
      });
      await this.activity.record(tx, {
        organizationId,
        customerId: row.customerId,
        enquiryId: row.id,
        actorId: p.employeeId,
        type: "enquiry.owner_changed",
        payload: { enquiryId: row.id, fromEmployeeId: fromId, toEmployeeId: to.id },
      });
    }
    return rows.length;
  }

  private async moveTasks(
    tx: Tx,
    p: Principal,
    fromId: string,
    to: Target,
    reason: string,
    meta: Meta,
  ): Promise<number> {
    const organizationId = p.organizationId;
    await tx.$queryRaw`SELECT "id" FROM "Task"
       WHERE "organizationId" = ${organizationId}::uuid AND "assigneeId" = ${fromId}::uuid
         AND "status" = 'OPEN'
       ORDER BY "id" FOR UPDATE`;
    const rows = await tx.task.findMany({
      where: { organizationId, assigneeId: fromId, status: "OPEN" },
      select: { id: true, customerId: true, enquiryId: true },
      orderBy: { id: "asc" },
    });
    for (const row of rows) {
      if (!(await this.targetSees(tx, to, row))) throw cannotSeeRecord();
      await tx.task.update({
        where: { id: row.id },
        data: {
          assigneeId: to.id,
          departmentId: to.primaryDepartmentId,
          version: { increment: 1 },
        },
      });
      await this.audit.record(tx, {
        organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "TASK_REASSIGNED",
        entityType: "Task",
        entityId: row.id,
        before: { assigneeId: fromId },
        after: { assigneeId: to.id },
        reason,
      });
      if (row.customerId !== null) {
        await this.activity.record(tx, {
          organizationId,
          customerId: row.customerId,
          enquiryId: row.enquiryId ?? undefined,
          actorId: p.employeeId,
          type: "task.reassigned",
          payload: { taskId: row.id, fromEmployeeId: fromId, toEmployeeId: to.id },
        });
      }
    }
    return rows.length;
  }

  /**
   * Whether the target can see the customer and enquiry a task is linked to (D-081 (3), as a single
   * reassignment), read inside the handover transaction so that records moved earlier in it are judged at
   * their new owners. A payment reminder's booking is not required: the reminder carries no amount and its
   * booking link is shown only to viewers of the booking (D-082 (3)). Scope only, as for every assignee check.
   */
  private async targetSees(
    tx: Tx,
    to: Target,
    row: { customerId: string | null; enquiryId: string | null },
  ): Promise<boolean> {
    const organizationId = to.principal.organizationId;
    if (row.customerId !== null) {
      const c = await tx.customer.findFirst({
        where: { id: row.customerId, organizationId },
        select: {
          id: true,
          organizationId: true,
          ownerId: true,
          createdById: true,
          departmentId: true,
        },
      });
      if (!c || !(await this.customers.canAccess(to.principal, "customers.view", c))) return false;
    }
    if (row.enquiryId !== null) {
      const e = await tx.enquiry.findFirst({
        where: { id: row.enquiryId, organizationId },
        select: {
          id: true,
          organizationId: true,
          ownerId: true,
          createdById: true,
          departmentId: true,
        },
      });
      if (!e || !(await this.enquiries.canAccess(to.principal, "enquiries.view", e))) return false;
    }
    return true;
  }
}
