/**
 * Payment reminder sync (FIN-003-BE, D-082). Brings one booking's reminder tasks in line with its current
 * instalment schedule. `syncBooking` runs inside the caller's transaction, after the write that changed the
 * booking's money or schedule, so a failure rolls that write back too. It takes the booking row lock first (the
 * same lock the payment and schedule writes take), then reads the schedule with its remaining amounts (the D-079
 * ledger through D-080 allocation), the settings and the reminders already recorded, and asks the pure planner
 * (payments/reminder-planner.ts) what to create and what to close. Nothing here decides a reminder itself.
 *
 * - A created reminder is a PAYMENT_REMINDER task (no creator, never private, linked to the booking and its
 *   customer) plus a PaymentReminder row in a savepoint: a unique violation of that row means another run
 *   already created it, so the task is rolled back and nothing is reported as an error.
 * - A closed reminder is cancelled by the system (no cancelling employee) with REMINDER_CLOSE_REASON_TEXT.
 * - Audit rows (TASK_CREATED / TASK_CANCELLED) and timeline events (task.created / task.cancelled) carry no
 *   actor and no amount: ids, codes and the reason code only.
 */
import { Inject, Injectable } from "@nestjs/common";
import {
  type BookingStatus,
  paymentReminderTitle,
  REMINDER_CLOSE_REASON_TEXT,
} from "@ghar/contracts";
import { ActivityWriter } from "../activity/activity-writer";
import { AuditService } from "../audit/audit.service";
import { lockBooking } from "../bookings/booking-lock";
import { type Tx } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import {
  planReminders,
  type ExistingReminder,
  type PlannerInstalment,
  type ReminderPlan,
} from "../payments/reminder-planner";
import { allocateSchedule, type ScheduleLine } from "../payments/schedule-allocation";
import { dateOf, dayOf, ledgerOf, netReceivedOf } from "../payments/schedule-views";
import { ReminderSettingsService } from "./reminder-settings.service";
import { reminderDueAt } from "./reminder-time";

const SAVEPOINT = "payment_reminder_create";

export interface ReminderSyncResult {
  created: number;
  closed: number;
}

/** The employee a reminder is assigned to (booking owner, or the organisation owner as the fallback). */
interface Assignee {
  employeeId: string;
  primaryDepartmentId: string | null;
}

type PlannedCreate = ReminderPlan["create"][number];

/** The booking fields the sync reads (the status is the one under the row lock). */
interface BookingView {
  id: string;
  number: string;
  status: BookingStatus;
  totalPaise: bigint;
  customerId: string;
  ownerId: string;
}

/**
 * Whether an error is a unique violation of the PaymentReminder key (Prisma P2002 or PostgreSQL 23505). Such a
 * violation means the reminder already exists; any other error propagates.
 */
export function isReminderDuplicate(e: unknown): boolean {
  if (typeof e !== "object" || e === null) return false;
  const err = e as { code?: unknown; message?: unknown; meta?: unknown };
  const text = JSON.stringify({ message: err.message, meta: err.meta });
  const unique =
    err.code === "P2002" ||
    err.code === "23505" ||
    text.includes("23505") ||
    text.includes("duplicate key value");
  if (!unique) return false;
  return text.includes("PaymentReminder") || text.includes("dueDate");
}

@Injectable()
export class ReminderSyncService {
  constructor(
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ActivityWriter) private readonly activity: ActivityWriter,
    @Inject(ReminderSettingsService) private readonly settings: ReminderSettingsService,
  ) {}

  /**
   * Plans and applies the reminders of one booking (see the header). `today` is the Asia/Kolkata calendar date
   * (YYYY-MM-DD) the caller decided on. Throws (and so rolls back the caller's transaction) on any error other
   * than the duplicate of a reminder that already exists.
   */
  async syncBooking(
    tx: Tx,
    organizationId: string,
    bookingId: string,
    today: string,
  ): Promise<ReminderSyncResult> {
    const lock = await lockBooking(tx, organizationId, bookingId);
    const row = await tx.booking.findFirstOrThrow({
      where: { id: bookingId, organizationId },
      select: { number: true, totalPaise: true, customerId: true, ownerId: true },
    });
    const booking: BookingView = {
      id: lock.id,
      number: row.number,
      status: lock.status,
      totalPaise: row.totalPaise,
      customerId: row.customerId,
      ownerId: row.ownerId,
    };

    const instalments = await this.instalmentsOf(tx, organizationId, booking, today);
    const offsets = await this.settings.offsetsOf(tx, organizationId);
    const rows = await tx.paymentReminder.findMany({
      where: { organizationId, bookingId },
      select: {
        seq: true,
        dueDate: true,
        kind: true,
        taskId: true,
        task: { select: { status: true } },
      },
    });
    const existing: ExistingReminder[] = rows.map((r) => ({
      taskId: r.taskId,
      seq: r.seq,
      dueDate: dayOf(r.dueDate),
      kind: r.kind,
      open: r.task.status === "OPEN",
    }));
    const plan = planReminders(
      today,
      booking.status,
      { before: offsets.daysBefore, after: offsets.daysAfter },
      instalments,
      existing,
    );

    let created = 0;
    if (plan.create.length > 0) {
      const assignee = await this.assigneeOf(tx, organizationId, booking.ownerId);
      for (const c of plan.create) {
        if (await this.create(tx, organizationId, booking, assignee, c, today)) created += 1;
      }
    }
    const closed = await this.close(tx, organizationId, plan.close);
    return { created, closed };
  }

  /** The current schedule's instalments with their remaining amounts (empty when no schedule is set). */
  private async instalmentsOf(
    tx: Tx,
    organizationId: string,
    booking: Pick<BookingView, "id" | "number" | "status" | "totalPaise">,
    today: string,
  ): Promise<PlannerInstalment[]> {
    const head = await tx.paymentScheduleRevision.findFirst({
      where: { organizationId, bookingId: booking.id },
      orderBy: { revision: "desc" },
      select: {
        instalments: {
          orderBy: { seq: "asc" },
          select: { seq: true, label: true, dueDate: true, amountPaise: true },
        },
      },
    });
    if (!head) return [];
    const payments = await tx.customerPayment.findMany({
      where: { organizationId, bookingId: booking.id },
      select: {
        status: true,
        amountPaise: true,
        returns: { select: { kind: true, amountPaise: true } },
      },
    });
    const net = netReceivedOf(booking, ledgerOf(payments));
    const lines: ScheduleLine[] = head.instalments.map((i) => ({
      seq: i.seq,
      label: i.label,
      dueDate: dayOf(i.dueDate),
      amountPaise: i.amountPaise,
    }));
    return allocateSchedule(lines, net, today, booking.status).instalments.map((i) => ({
      seq: i.seq,
      label: i.label,
      dueDate: i.dueDate,
      remainingPaise: BigInt(i.remainingPaise),
    }));
  }

  /**
   * The booking owner when active and holding followups.view (an organisation owner holds every grant); otherwise
   * the organisation owner (D-082 (2)).
   */
  private async assigneeOf(tx: Tx, organizationId: string, ownerId: string): Promise<Assignee> {
    const owner = await tx.employee.findFirst({
      where: { id: ownerId, organizationId },
      select: {
        id: true,
        primaryDepartmentId: true,
        user: { select: { status: true, ownedOrganization: { select: { id: true } } } },
        permissions: {
          where: { module: "followups", action: "view" },
          select: { module: true },
          take: 1,
        },
      },
    });
    if (
      owner &&
      owner.user.status === "ACTIVE" &&
      (owner.user.ownedOrganization !== null || owner.permissions.length > 0)
    ) {
      return { employeeId: owner.id, primaryDepartmentId: owner.primaryDepartmentId };
    }
    const orgOwner = await tx.employee.findFirst({
      where: { organizationId, user: { ownedOrganization: { is: { id: organizationId } } } },
      select: { id: true, primaryDepartmentId: true },
    });
    if (!orgOwner) throw new Error("the organisation owner has no employee record");
    return { employeeId: orgOwner.id, primaryDepartmentId: orgOwner.primaryDepartmentId };
  }

  /**
   * Creates one reminder task and its record in a savepoint. Returns false when the record already exists (the
   * savepoint, with the task, is rolled back), true when created.
   */
  private async create(
    tx: Tx,
    organizationId: string,
    booking: Pick<BookingView, "id" | "number" | "customerId">,
    assignee: Assignee,
    c: PlannedCreate,
    today: string,
  ): Promise<boolean> {
    const dueAt = reminderDueAt(c.kind === "BEFORE_DUE" ? c.dueDate : today);
    await tx.$executeRawUnsafe(`SAVEPOINT ${SAVEPOINT}`);
    try {
      const task = await tx.task.create({
        data: {
          organizationId,
          type: "PAYMENT_REMINDER",
          title: paymentReminderTitle(c.kind, c.label, c.dueDate, booking.number),
          details: null,
          dueAt,
          isPrivate: false,
          status: "OPEN",
          customerId: booking.customerId,
          enquiryId: null,
          bookingId: booking.id,
          assigneeId: assignee.employeeId,
          createdById: null,
          departmentId: assignee.primaryDepartmentId,
          version: 1,
        },
        select: { id: true },
      });
      await tx.paymentReminder.create({
        data: {
          organizationId,
          bookingId: booking.id,
          seq: c.seq,
          dueDate: dateOf(c.dueDate),
          kind: c.kind,
          taskId: task.id,
        },
      });
      await this.audit.record(tx, {
        organizationId,
        actorUserId: null,
        action: "TASK_CREATED",
        entityType: "Task",
        entityId: task.id,
        after: {
          type: "PAYMENT_REMINDER",
          assigneeId: assignee.employeeId,
          customerId: booking.customerId,
          bookingId: booking.id,
          isPrivate: false,
          kind: c.kind,
        } as Prisma.InputJsonObject,
      });
      await this.activity.record(tx, {
        organizationId,
        customerId: booking.customerId,
        actorId: null,
        type: "task.created",
        payload: { taskId: task.id },
      });
      await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${SAVEPOINT}`);
      return true;
    } catch (e) {
      if (!isReminderDuplicate(e)) throw e;
      await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${SAVEPOINT}`);
      await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${SAVEPOINT}`);
      return false;
    }
  }

  /** Cancels the open reminder tasks the planner names (only those still OPEN: a race with staff is not an error). */
  private async close(
    tx: Tx,
    organizationId: string,
    close: ReminderPlan["close"],
  ): Promise<number> {
    let closed = 0;
    for (const c of close) {
      const res = await tx.task.updateMany({
        where: { id: c.taskId, organizationId, status: "OPEN" },
        data: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancelledById: null,
          cancelReason: REMINDER_CLOSE_REASON_TEXT[c.reason],
          version: { increment: 1 },
        },
      });
      if (res.count !== 1) continue;
      closed += 1;
      const task = await tx.task.findFirstOrThrow({
        where: { id: c.taskId, organizationId },
        select: { customerId: true },
      });
      await this.audit.record(tx, {
        organizationId,
        actorUserId: null,
        action: "TASK_CANCELLED",
        entityType: "Task",
        entityId: c.taskId,
        after: { status: "CANCELLED", closeReason: c.reason } as Prisma.InputJsonObject,
      });
      if (task.customerId !== null) {
        await this.activity.record(tx, {
          organizationId,
          customerId: task.customerId,
          actorId: null,
          type: "task.cancelled",
          payload: { taskId: c.taskId },
        });
      }
    }
    return closed;
  }
}
