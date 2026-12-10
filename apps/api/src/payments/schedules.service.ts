/**
 * Instalment schedules (FIN-002-BE, D-080): the schedule of a booking (read and append-only revisions) and the
 * due list. Every route: `sensitive.customer_payments` first (403), then the booking inside the caller's scope
 * for the route's finance key (identical 404 for missing, foreign and out-of-scope). The due list returns only
 * bookings in the caller's finance.view scope. A revision is written in one transaction under the booking row
 * lock, with its audit row (ids and revision numbers only). Coverage comes from ./schedule-allocation through
 * ./schedule-views; nothing here reimplements it.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  type BookingSchedule,
  type BookingStatus,
  type DueInstalmentsPage,
  type DueInstalmentsQuery,
  type PermissionKey,
  type ScheduleBusinessRuleCode,
  type SetScheduleRequest,
} from "@ghar/contracts";
import { AuditService } from "../audit/audit.service";
import { hasSensitive, type Principal } from "../access/access-core";
import {
  BusinessRuleException,
  InvalidInputException,
  PermissionDeniedException,
  VersionConflictException,
} from "../access/exceptions";
import { type CrmMeta } from "../crm/crm-common";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { BookingAccessService } from "../bookings/booking-access.service";
import { lockBooking } from "../bookings/booking-lock";
import { ReminderSyncService } from "../reminders/reminder-sync.service";
import { kolkataToday } from "../quotations/quotation-lock";
import {
  addDays,
  bookingScheduleOf,
  compareDue,
  dateOf,
  decodeDueCursor,
  dayOf,
  duePageOf,
  encodeDueCursor,
  inDueWindow,
  ledgerOf,
  openInstalmentsOf,
  type RevisionRow,
  type ScheduleBooking,
} from "./schedule-views";

const SENSITIVE = "sensitive.customer_payments" as const;

/** The booking fields a schedule route needs: scope fields, status, total and the customer's name. */
const BOOKING_SCOPE_SELECT = {
  id: true,
  organizationId: true,
  ownerId: true,
  createdById: true,
  departmentId: true,
  number: true,
  status: true,
  totalPaise: true,
} as const;

type ScopedBooking = Prisma.BookingGetPayload<{ select: typeof BOOKING_SCOPE_SELECT }>;

/** Every revision of a booking with its instalments (seq order) and author. */
const REVISION_SELECT = {
  revision: true,
  reason: true,
  createdAt: true,
  createdBy: { select: { id: true, name: true } },
  instalments: {
    orderBy: { seq: "asc" },
    select: { seq: true, label: true, dueDate: true, amountPaise: true },
  },
} as const satisfies Prisma.PaymentScheduleRevisionSelect;

/** Payments of a booking as the coverage formulas read them. */
const LEDGER_SELECT = {
  bookingId: true,
  status: true,
  amountPaise: true,
  returns: { select: { kind: true, amountPaise: true } },
} as const;

function assertSensitive(p: Principal): void {
  if (!hasSensitive(p, SENSITIVE)) throw new PermissionDeniedException(SENSITIVE);
}

/** A 422 BUSINESS_RULE_VIOLATION with one field error (empty path). Codes come from the contract. */
function scheduleRule(code: ScheduleBusinessRuleCode, message: string): BusinessRuleException {
  return new BusinessRuleException([{ path: "", code, message }]);
}

/** Same labels, due dates and amounts in the same order: a revision identical to the current one. */
function sameAsCurrent(
  current: RevisionRow["instalments"],
  next: SetScheduleRequest["instalments"],
): boolean {
  if (current.length !== next.length) return false;
  return current.every((c, i) => {
    const n = next[i];
    return (
      n !== undefined &&
      c.label === n.label &&
      dayOf(c.dueDate) === n.dueDate &&
      c.amountPaise === BigInt(n.amountPaise)
    );
  });
}

@Injectable()
export class SchedulesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BookingAccessService) private readonly access: BookingAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ReminderSyncService) private readonly reminders: ReminderSyncService,
  ) {}

  // ---- reads -------------------------------------------------------------------------------------

  /** The schedule of one booking: current revision with coverage, and the full history. Audited as a read. */
  async getForBooking(p: Principal, bookingId: string, meta: CrmMeta): Promise<BookingSchedule> {
    assertSensitive(p);
    const b = await this.bookingFor(p, "finance.view", bookingId);
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      await this.auditRecord(tx, p, meta, {
        action: "PAYMENT_SCHEDULE_VIEWED",
        entityType: "Booking",
        entityId: b.id,
      });
      return this.viewOf(tx, p, b.id, kolkataToday(now));
    });
  }

  /** The open instalments of the caller's bookings (overdue, or upcoming within `withinDays`). Audited as a read. */
  async dueInstalments(
    p: Principal,
    q: DueInstalmentsQuery,
    meta: CrmMeta,
  ): Promise<DueInstalmentsPage> {
    assertSensitive(p);
    const org = p.organizationId;
    const cursor = q.cursor === undefined ? null : decodeDueCursor(q.cursor);
    if (q.cursor !== undefined && cursor === null) {
      throw new InvalidInputException([
        { path: "cursor", code: "invalid_cursor", message: "Unknown or malformed cursor" },
      ]);
    }
    const today = kolkataToday(new Date());
    // A booking can only hold a due item when one of its revisions has an instalment inside the window (a
    // superset of the current revision, so the filter never drops a due item).
    const edge = q.filter === "overdue" ? addDays(today, -1) : addDays(today, q.withinDays);
    const scope = await this.access.listWhere(p, "finance.view");

    return this.prisma.$transaction(async (tx) => {
      await this.auditRecord(tx, p, meta, {
        action: "INSTALMENTS_DUE_VIEWED",
        entityType: "Organization",
        entityId: org,
      });
      const bookings = await tx.booking.findMany({
        where: {
          AND: [
            scope,
            { status: { not: "CANCELLED" } },
            {
              paymentScheduleRevisions: {
                some: { instalments: { some: { dueDate: { lte: dateOf(edge) } } } },
              },
            },
          ],
        },
        select: {
          id: true,
          number: true,
          status: true,
          totalPaise: true,
          customer: { select: { displayName: true } },
          paymentScheduleRevisions: {
            orderBy: { revision: "desc" },
            take: 1,
            select: REVISION_SELECT,
          },
        },
      });
      const ids = bookings.map((b) => b.id);
      const payments =
        ids.length === 0
          ? []
          : await tx.customerPayment.findMany({
              where: { organizationId: org, bookingId: { in: ids } },
              select: LEDGER_SELECT,
            });
      const ledgers = new Map<string, typeof payments>();
      for (const pay of payments) {
        const list = ledgers.get(pay.bookingId) ?? [];
        list.push(pay);
        ledgers.set(pay.bookingId, list);
      }

      const all = bookings.flatMap((b) => {
        const head = b.paymentScheduleRevisions[0];
        if (!head) return [];
        return openInstalmentsOf({
          booking: {
            id: b.id,
            number: b.number,
            status: b.status,
            totalPaise: b.totalPaise,
            customerName: b.customer.displayName,
          },
          head,
          ledger: ledgerOf(ledgers.get(b.id) ?? []),
          today,
        });
      });

      const windowed = all
        .filter((i) => inDueWindow(i.dueDate, q.filter, today, q.withinDays))
        .sort((a, b) => compareDue(a, b));
      const after = cursor === null ? windowed : windowed.filter((i) => compareDue(i, cursor) > 0);
      const page = after.slice(0, q.limit);
      const last = page[page.length - 1];
      const nextCursor =
        after.length > page.length && last !== undefined
          ? encodeDueCursor({
              dueDate: last.dueDate,
              bookingNumber: last.bookingNumber,
              seq: last.seq,
            })
          : null;
      return duePageOf({ today, items: page, nextCursor });
    });
  }

  // ---- writes ------------------------------------------------------------------------------------

  /**
   * Stores the next revision of the booking's schedule (D-080). Under the booking row lock: the expected
   * revision must be the current one (409), the booking must not be CANCELLED (422), the instalments must sum
   * to the booking total (422) and must differ from the current revision (422). Returns the full schedule.
   */
  async set(
    p: Principal,
    bookingId: string,
    body: SetScheduleRequest,
    meta: CrmMeta,
  ): Promise<BookingSchedule> {
    assertSensitive(p);
    const b = await this.bookingFor(p, "finance.edit", bookingId);
    const org = p.organizationId;
    await this.prisma.$transaction(async (tx) => {
      const lock = await lockBooking(tx, org, b.id);
      const existing = await tx.paymentScheduleRevision.findFirst({
        where: { organizationId: org, bookingId: b.id },
        orderBy: { revision: "desc" },
        select: REVISION_SELECT,
      });
      const currentNumber = existing?.revision ?? 0;
      if (body.expectedRevision !== currentNumber) {
        throw new VersionConflictException(String(currentNumber));
      }
      if (lock.status === "CANCELLED") {
        throw scheduleRule("booking_cancelled", "A cancelled booking takes no schedule change");
      }
      const sum = body.instalments.reduce((s, x) => s + BigInt(x.amountPaise), 0n);
      if (sum !== b.totalPaise) {
        throw scheduleRule(
          "schedule_total_mismatch",
          "The instalments must add up to the booking total",
        );
      }
      if (existing && sameAsCurrent(existing.instalments, body.instalments)) {
        throw scheduleRule(
          "schedule_unchanged",
          "The schedule is the same as the current revision",
        );
      }

      const revision = currentNumber + 1;
      const row = await tx.paymentScheduleRevision.create({
        data: {
          organizationId: org,
          bookingId: b.id,
          revision,
          // The first schedule has no reason (CHECK); every later revision carries one.
          reason: revision === 1 ? null : (body.reason ?? null),
          createdById: p.employeeId,
        },
        select: { id: true },
      });
      await tx.paymentInstalment.createMany({
        data: body.instalments.map((x, i) => ({
          organizationId: org,
          revisionId: row.id,
          seq: i + 1,
          label: x.label,
          dueDate: dateOf(x.dueDate),
          amountPaise: BigInt(x.amountPaise),
        })),
      });
      await this.audit.record(tx, {
        organizationId: org,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "PAYMENT_SCHEDULE_SET",
        entityType: "Booking",
        entityId: b.id,
        after: { revision } as Prisma.InputJsonObject,
      });
      await this.reminders.syncBooking(tx, org, b.id, kolkataToday(new Date()));
    });
    return this.prisma.$transaction((tx) => this.viewOf(tx, p, b.id, kolkataToday(new Date())));
  }

  // ---- helpers -----------------------------------------------------------------------------------

  /** The schedule view of one booking, read in the caller's transaction. */
  private async viewOf(
    tx: Tx,
    p: Principal,
    bookingId: string,
    today: string,
  ): Promise<BookingSchedule> {
    const org = p.organizationId;
    const row = await tx.booking.findFirstOrThrow({
      where: { id: bookingId, organizationId: org },
      select: BOOKING_SCOPE_SELECT,
    });
    const revisions = await tx.paymentScheduleRevision.findMany({
      where: { organizationId: org, bookingId },
      orderBy: { revision: "desc" },
      select: REVISION_SELECT,
    });
    const payments = await tx.customerPayment.findMany({
      where: { organizationId: org, bookingId },
      select: LEDGER_SELECT,
    });
    const booking: ScheduleBooking = {
      id: row.id,
      number: row.number,
      status: row.status as BookingStatus,
      totalPaise: row.totalPaise,
    };
    return bookingScheduleOf({
      booking,
      revisions,
      ledger: ledgerOf(payments),
      today,
      canEdit: await this.canEdit(p, row),
    });
  }

  /** finance.edit over the booking and the booking is not CANCELLED. */
  private async canEdit(p: Principal, b: ScopedBooking): Promise<boolean> {
    return b.status !== "CANCELLED" && (await this.access.canAccess(p, "finance.edit", b));
  }

  private async auditRecord(
    tx: Tx,
    p: Principal,
    meta: CrmMeta,
    e: {
      action: "PAYMENT_SCHEDULE_VIEWED" | "INSTALMENTS_DUE_VIEWED";
      entityType: "Booking" | "Organization";
      entityId: string;
    },
  ): Promise<void> {
    await this.audit.record(tx, {
      organizationId: p.organizationId,
      actorUserId: p.userId,
      actorIp: meta.ip,
      requestId: meta.requestId,
      action: e.action,
      entityType: e.entityType,
      entityId: e.entityId,
    });
  }

  /** Loads the booking in the organisation and the caller's `key` scope (identical 404 otherwise). */
  private async bookingFor(p: Principal, key: PermissionKey, id: string): Promise<ScopedBooking> {
    const b = await this.prisma.booking.findFirst({
      where: { id, organizationId: p.organizationId },
      select: BOOKING_SCOPE_SELECT,
    });
    if (!b || !(await this.access.canAccess(p, key, b))) throw new NotFoundException();
    return b;
  }
}
