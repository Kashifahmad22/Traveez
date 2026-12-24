/**
 * Payment status on booking views (BOOK-003, AC-15, D-095). The status is the FIN-001 collection status
 * (./collection, D-079, D-094) and `overdue` is the FIN-002 rule (./schedule-allocation, D-080): the same
 * functions the payments view and the schedule view use, so the three can never disagree. Nothing else about
 * payments leaves this file: no amount, date, receipt, method, schedule or reference. Anyone who may see the
 * booking gets the result; no finance or sensitive key is needed (contracts/payment-status.ts).
 */
import type { BookingPaymentStatus, BookingStatus } from "@ghar/contracts";
import type { Tx } from "../db/prisma.service";
import { collectionOf, type LedgerPayment } from "./collection";
import { allocateSchedule, type ScheduleLine } from "./schedule-allocation";
import { dayOf, ledgerOf } from "./schedule-views";

export interface PaymentStatusBooking {
  id: string;
  status: BookingStatus;
  totalPaise: bigint;
}

/**
 * One booking's status from its ledger and its current schedule revision (null: no schedule). overdue is true
 * when some instalment has money outstanding and a due date before today (Asia/Kolkata); never for a
 * CANCELLED booking (allocateSchedule), so a cancelled booking is never overdue.
 */
export function bookingPaymentStatusOf(args: {
  booking: PaymentStatusBooking;
  ledger: readonly LedgerPayment[];
  lines: readonly ScheduleLine[] | null;
  today: string;
}): BookingPaymentStatus {
  const { booking, ledger, lines, today } = args;
  const summary = collectionOf(booking.totalPaise, booking.status, ledger);
  const overdue =
    lines !== null &&
    allocateSchedule(
      lines,
      BigInt(summary.netReceivedPaise),
      today,
      booking.status,
    ).instalments.some((i) => i.isOverdue);
  return { status: summary.status, overdue };
}

/**
 * The statuses of a page of bookings in a fixed number of queries (one for the payments, one for the schedule
 * revisions, whatever the page size): no N+1. Revisions come newest first, so the first one seen per booking is
 * its current revision.
 */
export async function loadBookingPaymentStatuses(
  db: Tx,
  organizationId: string,
  bookings: readonly PaymentStatusBooking[],
  today: string,
): Promise<Map<string, BookingPaymentStatus>> {
  const out = new Map<string, BookingPaymentStatus>();
  const ids = bookings.map((b) => b.id);
  if (ids.length === 0) return out;
  const payments = await db.customerPayment.findMany({
    where: { organizationId, bookingId: { in: ids } },
    select: {
      bookingId: true,
      status: true,
      amountPaise: true,
      returns: { select: { kind: true, amountPaise: true } },
    },
  });
  const revisions = await db.paymentScheduleRevision.findMany({
    where: { organizationId, bookingId: { in: ids } },
    orderBy: { revision: "desc" },
    select: {
      bookingId: true,
      instalments: {
        orderBy: { seq: "asc" },
        select: { seq: true, label: true, dueDate: true, amountPaise: true },
      },
    },
  });
  const ledgers = new Map<string, typeof payments>();
  for (const p of payments) {
    const list = ledgers.get(p.bookingId) ?? [];
    list.push(p);
    ledgers.set(p.bookingId, list);
  }
  const heads = new Map<string, ScheduleLine[]>();
  for (const r of revisions) {
    if (heads.has(r.bookingId)) continue;
    heads.set(
      r.bookingId,
      r.instalments.map((i) => ({
        seq: i.seq,
        label: i.label,
        dueDate: dayOf(i.dueDate),
        amountPaise: i.amountPaise,
      })),
    );
  }
  for (const b of bookings) {
    out.set(
      b.id,
      bookingPaymentStatusOf({
        booking: b,
        ledger: ledgerOf(ledgers.get(b.id) ?? []),
        lines: heads.get(b.id) ?? null,
        today,
      }),
    );
  }
  return out;
}

/** The status of a booking the loader was asked for; a missing one is a programming error. */
export function statusOf(
  statuses: ReadonlyMap<string, BookingPaymentStatus>,
  bookingId: string,
): BookingPaymentStatus {
  const s = statuses.get(bookingId);
  if (!s) throw new Error(`payment status not loaded for booking ${bookingId}`);
  return s;
}
