/**
 * Follow-up and general tasks (CRM-5-BE, D-081). Every record decision goes through TaskAccessService
 * (scope and privacy) or the customer/enquiry access services (link visibility); every write runs in
 * one transaction with its audit row and, when the task is linked to a customer, its ActivityEvent.
 *
 * - Mutations lock the task row first (lockTask) and answer 422 `task_closed` once it is DONE or
 *   CANCELLED; then the expectedVersion check (409 VERSION_CONFLICT).
 * - Audit rows and events carry ids and codes only; text is read from the task when the timeline is
 *   served (ActivityWriter payloads).
 */
import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  type CancelTaskRequest,
  type CompleteTaskRequest,
  type CreateTaskRequest,
  type ReassignTaskRequest,
  type Task,
  type TaskListQuery,
  type TaskListResult,
  type UpdateTaskRequest,
  type OwnerCandidateQuery,
} from "@ghar/contracts";
import { can, type Principal } from "../access/access-core";
import { PermissionDeniedException, VersionConflictException } from "../access/exceptions";
import { ActivityWriter } from "../activity/activity-writer";
import { AuditService } from "../audit/audit.service";
import { BookingAccessService } from "../bookings/booking-access.service";
import { CustomerAccessService } from "../customers/customer-access.service";
import { EnquiryAccessService } from "../enquiries/enquiry-access.service";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { scopedCustomer, type CrmMeta } from "../crm/crm-common";
import {
  TaskAccessService,
  taskScopeWhere,
  taskVisibilityWhere,
  taskVisibleAfter,
  TASK_ROW_INCLUDE,
  type TaskRow,
} from "./task-access";
import { TaskAssigneesService, type TaskLinkFields } from "./task-assignees";
import { istDateOf, dueWhere } from "./task-due";
import { assertOpen, lockTask, taskBusinessRule } from "./task-lock";
import { taskViewOf } from "./task-views";

export type TaskListPage = TaskListResult;

/** Where a task is linked, and the records the assignee must see (customer or enquiry). */
interface LinkTarget {
  customerId: string | null;
  enquiryId: string | null;
  fields: TaskLinkFields;
}

const ORDER: Prisma.TaskOrderByWithRelationInput[] = [
  { dueAt: { sort: "asc", nulls: "last" } },
  { createdAt: "asc" },
  { id: "asc" },
];

@Injectable()
export class TasksService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TaskAccessService) private readonly access: TaskAccessService,
    @Inject(TaskAssigneesService) private readonly assignees: TaskAssigneesService,
    @Inject(CustomerAccessService) private readonly customers: CustomerAccessService,
    @Inject(EnquiryAccessService) private readonly enquiries: EnquiryAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ActivityWriter) private readonly activity: ActivityWriter,
    @Inject(BookingAccessService) private readonly bookings: BookingAccessService,
  ) {}

  async list(p: Principal, q: TaskListQuery): Promise<TaskListPage> {
    const now = new Date();
    const filters: Prisma.TaskWhereInput[] = [taskVisibilityWhere(p)];
    if (q.view === "assigned") filters.push({ assigneeId: p.employeeId });
    else if (q.view === "created") filters.push({ createdById: p.employeeId });
    else filters.push(taskScopeWhere(p, "followups.view"));
    filters.push({ status: q.status });
    if (q.type) filters.push({ type: q.type });
    if (q.customerId) {
      await scopedCustomer(this.customers, p, q.customerId);
      filters.push({ customerId: q.customerId });
    }
    if (q.enquiryId) {
      await this.enquiries.loadScoped(p, "enquiries.view", q.enquiryId);
      filters.push({ enquiryId: q.enquiryId });
    }
    if (q.bookingId) {
      // The booking must be visible to the caller (bookings.view scope or the finance reach), else 404.
      if (!(await this.bookings.visibleIds(p, [q.bookingId])).has(q.bookingId)) {
        throw new NotFoundException();
      }
      filters.push({ bookingId: q.bookingId });
    }
    if (q.due) filters.push(dueWhere(q.due, istDateOf(now)));
    const where: Prisma.TaskWhereInput = { AND: filters };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.task.count({ where }),
      this.prisma.task.findMany({
        where,
        include: TASK_ROW_INCLUDE,
        orderBy: ORDER,
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: await this.views(p, rows, now),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async get(p: Principal, id: string): Promise<Task> {
    return this.one(p, await this.access.loadScoped(p, "followups.view", id));
  }

  async create(p: Principal, b: CreateTaskRequest, meta: CrmMeta): Promise<Task> {
    const link = await this.linkOf(p, b);
    const assigneeId = b.assigneeId ?? p.employeeId;
    if (assigneeId !== p.employeeId && !can(p, "followups.assign")) {
      throw new PermissionDeniedException("followups.assign");
    }
    const assignee = await this.assignees.validate(p, assigneeId, link.fields);

    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.task.create({
        data: {
          organizationId: p.organizationId,
          type: b.type,
          title: b.title,
          details: b.details ?? null,
          dueAt: b.dueAt ? new Date(b.dueAt) : null,
          isPrivate: b.isPrivate,
          status: "OPEN",
          customerId: link.customerId,
          enquiryId: link.enquiryId,
          assigneeId: assignee.employeeId,
          createdById: p.employeeId,
          departmentId: assignee.primaryDepartmentId,
          version: 1,
        },
        select: { id: true },
      });
      const loaded = await this.loadInTx(tx, p.organizationId, created.id);
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "TASK_CREATED",
        entityType: "Task",
        entityId: created.id,
        after: {
          type: b.type,
          assigneeId: assignee.employeeId,
          customerId: link.customerId,
          enquiryId: link.enquiryId,
          isPrivate: b.isPrivate,
        } as Prisma.InputJsonObject,
      });
      if (link.customerId) {
        await this.activity.record(tx, {
          organizationId: p.organizationId,
          customerId: link.customerId,
          enquiryId: link.enquiryId ?? undefined,
          actorId: p.employeeId,
          type: "task.created",
          payload: { taskId: created.id },
        });
      }
      return loaded;
    });
    return this.one(p, row);
  }

  async update(p: Principal, id: string, b: UpdateTaskRequest, meta: CrmMeta): Promise<Task> {
    const scoped = await this.access.loadScoped(p, "followups.edit", id);
    // Checked after the scope (404 first, as for every task): the server owns payment reminders (D-082 (4)).
    if (scoped.type === "PAYMENT_REMINDER") {
      throw taskBusinessRule(
        "task_system_managed",
        "A payment reminder is managed by the system; complete, cancel or reassign it instead",
      );
    }
    const row = await this.prisma.$transaction(async (tx) => {
      const cur = await lockTask(tx, p.organizationId, id);
      assertOpen(cur);
      if (b.expectedVersion !== cur.version) {
        throw new VersionConflictException(String(cur.version));
      }
      const next = {
        title: b.title ?? cur.title,
        details: b.details !== undefined ? b.details : cur.details,
        dueAt: b.dueAt !== undefined ? (b.dueAt ? new Date(b.dueAt) : null) : cur.dueAt,
        isPrivate: b.isPrivate ?? cur.isPrivate,
      };
      const changed: ("title" | "details" | "dueAt" | "isPrivate")[] = [];
      if (next.title !== cur.title) changed.push("title");
      if (next.details !== cur.details) changed.push("details");
      if ((next.dueAt?.getTime() ?? null) !== (cur.dueAt?.getTime() ?? null)) changed.push("dueAt");
      if (next.isPrivate !== cur.isPrivate) changed.push("isPrivate");
      // A change writes nothing when it changes nothing (the version check above still applies).
      if (changed.length === 0) return cur;
      // The caller must still see the task after it: making a task private hides it from anyone who
      // is neither its creator, its assignee nor the owner.
      if (!taskVisibleAfter(p, { ...cur, isPrivate: next.isPrivate }))
        throw new NotFoundException();

      const res = await tx.task.updateMany({
        where: { id, organizationId: p.organizationId, version: b.expectedVersion, status: "OPEN" },
        data: {
          title: next.title,
          details: next.details,
          dueAt: next.dueAt,
          isPrivate: next.isPrivate,
          version: { increment: 1 },
        },
      });
      if (res.count === 0) await this.conflict(tx, p.organizationId, id);
      const loaded = await this.loadInTx(tx, p.organizationId, id);
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "TASK_UPDATED",
        entityType: "Task",
        entityId: id,
        after: { changedFields: changed } as Prisma.InputJsonObject,
      });
      if (cur.customerId) {
        await this.activity.record(tx, {
          organizationId: p.organizationId,
          customerId: cur.customerId,
          enquiryId: cur.enquiryId ?? undefined,
          actorId: p.employeeId,
          type: "task.updated",
          payload: { taskId: id, changedFields: changed },
        });
      }
      return loaded;
    });
    return this.one(p, row);
  }

  async complete(p: Principal, id: string, b: CompleteTaskRequest, meta: CrmMeta): Promise<Task> {
    await this.access.loadScoped(p, "followups.edit", id);
    const row = await this.prisma.$transaction(async (tx) => {
      const cur = await lockTask(tx, p.organizationId, id);
      assertOpen(cur);
      if (b.expectedVersion !== cur.version) {
        throw new VersionConflictException(String(cur.version));
      }
      if (cur.type === "FOLLOW_UP" && b.outcome === undefined) {
        throw taskBusinessRule(
          "outcome_required",
          "A follow-up needs an outcome before it is completed",
          "outcome",
        );
      }
      const res = await tx.task.updateMany({
        where: { id, organizationId: p.organizationId, version: b.expectedVersion, status: "OPEN" },
        data: {
          status: "DONE",
          completedAt: new Date(),
          completedById: p.employeeId,
          outcome: b.outcome ?? null,
          version: { increment: 1 },
        },
      });
      if (res.count === 0) await this.conflict(tx, p.organizationId, id);
      const loaded = await this.loadInTx(tx, p.organizationId, id);
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "TASK_COMPLETED",
        entityType: "Task",
        entityId: id,
        after: { status: "DONE" } as Prisma.InputJsonObject,
      });
      if (cur.customerId) {
        await this.activity.record(tx, {
          organizationId: p.organizationId,
          customerId: cur.customerId,
          enquiryId: cur.enquiryId ?? undefined,
          actorId: p.employeeId,
          type: "task.completed",
          payload: { taskId: id },
        });
      }
      return loaded;
    });
    return this.one(p, row);
  }

  async cancel(p: Principal, id: string, b: CancelTaskRequest, meta: CrmMeta): Promise<Task> {
    await this.access.loadScoped(p, "followups.delete", id);
    const row = await this.prisma.$transaction(async (tx) => {
      const cur = await lockTask(tx, p.organizationId, id);
      assertOpen(cur);
      if (b.expectedVersion !== cur.version) {
        throw new VersionConflictException(String(cur.version));
      }
      const res = await tx.task.updateMany({
        where: { id, organizationId: p.organizationId, version: b.expectedVersion, status: "OPEN" },
        data: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancelledById: p.employeeId,
          cancelReason: b.reason,
          version: { increment: 1 },
        },
      });
      if (res.count === 0) await this.conflict(tx, p.organizationId, id);
      const loaded = await this.loadInTx(tx, p.organizationId, id);
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "TASK_CANCELLED",
        entityType: "Task",
        entityId: id,
        after: { status: "CANCELLED" } as Prisma.InputJsonObject,
      });
      if (cur.customerId) {
        await this.activity.record(tx, {
          organizationId: p.organizationId,
          customerId: cur.customerId,
          enquiryId: cur.enquiryId ?? undefined,
          actorId: p.employeeId,
          type: "task.cancelled",
          payload: { taskId: id },
        });
      }
      return loaded;
    });
    return this.one(p, row);
  }

  async reassign(p: Principal, id: string, b: ReassignTaskRequest, meta: CrmMeta): Promise<Task> {
    await this.access.loadScoped(p, "followups.assign", id);
    const row = await this.prisma.$transaction(async (tx) => {
      const cur = await lockTask(tx, p.organizationId, id);
      assertOpen(cur);
      if (b.expectedVersion !== cur.version) {
        throw new VersionConflictException(String(cur.version));
      }
      if (b.assigneeId === cur.assigneeId) {
        throw taskBusinessRule(
          "assignee_unchanged",
          "The task already belongs to this employee",
          "assigneeId",
        );
      }
      // D-050: a non-owner never assigns a task to themselves.
      if (!p.isOwner && b.assigneeId === p.employeeId) throw new ForbiddenException();
      const next = await this.assignees.validate(
        p,
        b.assigneeId,
        await this.linkFields(tx, cur),
        tx,
      );

      const res = await tx.task.updateMany({
        where: { id, organizationId: p.organizationId, version: b.expectedVersion, status: "OPEN" },
        data: {
          assigneeId: next.employeeId,
          departmentId: next.primaryDepartmentId,
          version: { increment: 1 },
        },
      });
      if (res.count === 0) await this.conflict(tx, p.organizationId, id);
      const loaded = await this.loadInTx(tx, p.organizationId, id);
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "TASK_REASSIGNED",
        entityType: "Task",
        entityId: id,
        before: { assigneeId: cur.assigneeId } as Prisma.InputJsonObject,
        after: { assigneeId: next.employeeId } as Prisma.InputJsonObject,
      });
      if (cur.customerId) {
        await this.activity.record(tx, {
          organizationId: p.organizationId,
          customerId: cur.customerId,
          enquiryId: cur.enquiryId ?? undefined,
          actorId: p.employeeId,
          type: "task.reassigned",
          payload: { taskId: id, fromEmployeeId: cur.assigneeId, toEmployeeId: next.employeeId },
        });
      }
      return loaded;
    });
    return this.one(p, row);
  }

  async assigneeCandidates(p: Principal, q: OwnerCandidateQuery) {
    return this.assignees.candidates(p, q);
  }

  /**
   * The link of a new task. The caller must see the linked record (404 otherwise); an enquiry link
   * takes the enquiry's customer. The record is returned so the assignee can be checked against it.
   */
  private async linkOf(
    p: Principal,
    b: { customerId?: string | undefined; enquiryId?: string | undefined },
  ): Promise<LinkTarget> {
    if (b.enquiryId !== undefined) {
      const e = await this.enquiries.loadScoped(p, "enquiries.view", b.enquiryId);
      return { customerId: e.customerId, enquiryId: e.id, fields: { enquiry: e } };
    }
    if (b.customerId !== undefined) {
      const c = await scopedCustomer(this.customers, p, b.customerId);
      return { customerId: c.id, enquiryId: null, fields: { customer: c } };
    }
    return { customerId: null, enquiryId: null, fields: {} };
  }

  /** The linked records of a stored task, read in the caller's transaction. */
  private async linkFields(tx: Tx, cur: TaskRow): Promise<TaskLinkFields> {
    if (cur.enquiryId !== null) {
      const e = await tx.enquiry.findFirst({
        where: { id: cur.enquiryId, organizationId: cur.organizationId },
        select: {
          id: true,
          organizationId: true,
          ownerId: true,
          createdById: true,
          departmentId: true,
        },
      });
      return e ? { enquiry: e } : {};
    }
    if (cur.customerId !== null) {
      const c = await tx.customer.findFirst({
        where: { id: cur.customerId, organizationId: cur.organizationId },
        select: {
          id: true,
          organizationId: true,
          ownerId: true,
          createdById: true,
          departmentId: true,
        },
      });
      return c ? { customer: c } : {};
    }
    return {};
  }

  /** Version conflict after a lost race: the current version is read under the row lock. */
  private async conflict(tx: Tx, organizationId: string, id: string): Promise<never> {
    const now = await tx.task.findFirstOrThrow({
      where: { id, organizationId },
      select: { version: true },
    });
    throw new VersionConflictException(String(now.version));
  }

  private loadInTx(tx: Tx, organizationId: string, id: string): Promise<TaskRow> {
    return tx.task.findUniqueOrThrow({
      where: { id, organizationId },
      include: TASK_ROW_INCLUDE,
    });
  }

  /**
   * Views of many rows; the customer and booking keys are computed in one query each (never per row). A
   * booking link is shown only when the viewer may see the booking (FIN-003, D-082 (3)).
   */
  private async views(p: Principal, rows: TaskRow[], now: Date): Promise<Task[]> {
    const customerIds = [...new Set(rows.flatMap((r) => (r.customerId ? [r.customerId] : [])))];
    const visible = new Set<string>();
    if (customerIds.length > 0) {
      const found = await this.prisma.customer.findMany({
        where: {
          AND: [await this.customers.listWhere(p, "customers.view"), { id: { in: customerIds } }],
        },
        select: { id: true },
      });
      for (const c of found) visible.add(c.id);
    }
    const bookingIds = [...new Set(rows.flatMap((r) => (r.bookingId ? [r.bookingId] : [])))];
    const bookingVisible = await this.bookings.visibleIds(p, bookingIds);
    return rows.map((r) =>
      taskViewOf(
        p,
        r,
        r.customerId !== null && visible.has(r.customerId),
        r.bookingId !== null && bookingVisible.has(r.bookingId),
        now,
      ),
    );
  }

  private async one(p: Principal, row: TaskRow): Promise<Task> {
    const [v] = await this.views(p, [row], new Date());
    if (!v) throw new NotFoundException();
    return v;
  }
}
