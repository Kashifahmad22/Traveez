/**
 * Views and pure helpers of instalment schedules (FIN-002-BE, D-080). Built from persisted rows only; the
 * coverage comes from ./schedule-allocation (the one place the allocation lives) and the net received from
 * ./collection (D-079). Every view passes its strict contract schema before it leaves the server; amounts are
 * strings (integer paise) and dates are YYYY-MM-DD in the Asia/Kolkata business calendar.
 */
import {
  type BookingSchedule,
  type BookingStatus,
  type DueInstalmentItem,
  type DueInstalmentsQuery,
  type DueInstalmentsPage,
  type PaymentReturnKind,
  type PaymentStatus,
  type ScheduleRevision,
  bookingScheduleSchema,
  currentScheduleSchema,
  dueInstalmentsPageSchema,
  scheduleRevisionSchema,
} from "@ghar/contracts";
import { collectionOf, type LedgerPayment } from "./collection";
import { allocateSchedule, daysOverdue, type ScheduleLine } from "./schedule-allocation";

/** overdue or upcoming (the due list query's filter). */
type DueFilter = DueInstalmentsQuery["filter"];

/** A schedule revision as read: instalments in seq order, the author's name for the history. */
export interface RevisionRow {
  revision: number;
  reason: string | null;
  createdAt: Date;
  createdBy: { id: string; name: string };
  instalments: readonly {
    seq: number;
    label: string;
    dueDate: Date;
    amountPaise: bigint;
  }[];
}

export interface ScheduleBooking {
  id: string;
  number: string;
  status: BookingStatus;
  totalPaise: bigint;
}

/** Calendar date of a DATE column (UTC midnight) as YYYY-MM-DD. */
export const dayOf = (d: Date): string => d.toISOString().slice(0, 10);

/** YYYY-MM-DD as the UTC midnight Date a DATE column stores. */
export const dateOf = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);

/** The calendar date `days` days after `iso` (negative goes back). */
export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

const instalmentOf = (i: RevisionRow["instalments"][number]) => ({
  seq: i.seq,
  label: i.label,
  dueDate: dayOf(i.dueDate),
  amountPaise: i.amountPaise.toString(),
});

/** The revision as the history shows it (instalments as entered, seq order). */
export function revisionOf(r: RevisionRow): ScheduleRevision {
  return scheduleRevisionSchema.parse({
    revision: r.revision,
    reason: r.reason,
    createdBy: { employeeId: r.createdBy.id, name: r.createdBy.name },
    createdAt: r.createdAt.toISOString(),
    instalments: [...r.instalments].sort((a, b) => a.seq - b.seq).map(instalmentOf),
  });
}

/** The instalments of a revision as the allocation reads them. */
export function linesOf(r: RevisionRow): ScheduleLine[] {
  return r.instalments.map((i) => ({
    seq: i.seq,
    label: i.label,
    dueDate: dayOf(i.dueDate),
    amountPaise: i.amountPaise,
  }));
}

/** The ledger rows as the collection formulas read them (D-079). */
export function ledgerOf(
  rows: readonly {
    status: string;
    amountPaise: bigint;
    returns: readonly { kind: string; amountPaise: bigint }[];
  }[],
): LedgerPayment[] {
  return rows.map((r) => ({
    status: r.status as PaymentStatus,
    amountPaise: r.amountPaise,
    returns: r.returns.map((x) => ({
      kind: x.kind as PaymentReturnKind,
      amountPaise: x.amountPaise,
    })),
  }));
}

/** D-079 net received of the booking (received − refunded − reversed; pending never counts). */
export function netReceivedOf(b: ScheduleBooking, ledger: readonly LedgerPayment[]): bigint {
  return BigInt(collectionOf(b.totalPaise, b.status, ledger).netReceivedPaise);
}

/**
 * The full schedule page of one booking. `revisions` is newest first (the current one is the first). A
 * CANCELLED booking has no overdue and no next due date (allocation rule).
 */
export function bookingScheduleOf(args: {
  booking: ScheduleBooking;
  revisions: readonly RevisionRow[];
  ledger: readonly LedgerPayment[];
  today: string;
  canEdit: boolean;
}): BookingSchedule {
  const { booking, revisions, today } = args;
  const net = netReceivedOf(booking, args.ledger);
  const head = revisions[0];
  let current: unknown = null;
  if (head) {
    const cov = allocateSchedule(linesOf(head), net, today, booking.status);
    current = currentScheduleSchema.parse({
      ...revisionOf(head),
      instalments: cov.instalments,
      overduePaise: cov.overduePaise,
      nextDue: cov.nextDue,
    });
  }
  return bookingScheduleSchema.parse({
    bookingId: booking.id,
    bookingNumber: booking.number,
    bookingStatus: booking.status,
    today,
    totalPaise: booking.totalPaise.toString(),
    netReceivedPaise: net.toString(),
    current,
    history: revisions.map(revisionOf),
    canEdit: args.canEdit,
  });
}

/**
 * The open instalments (remaining > 0) of one booking's current revision, before the due-list window. The
 * allocation is the same as the booking view's, so a due item always agrees with the schedule.
 */
export function openInstalmentsOf(args: {
  booking: ScheduleBooking & { customerName: string };
  head: RevisionRow;
  ledger: readonly LedgerPayment[];
  today: string;
}): DueInstalmentItem[] {
  const { booking, head, today } = args;
  const net = netReceivedOf(booking, args.ledger);
  const cov = allocateSchedule(linesOf(head), net, today, booking.status);
  const items: DueInstalmentItem[] = [];
  for (const i of cov.instalments) {
    if (i.remainingPaise === "0") continue;
    items.push({
      bookingId: booking.id,
      bookingNumber: booking.number,
      customerName: booking.customerName,
      seq: i.seq,
      label: i.label,
      dueDate: i.dueDate,
      amountPaise: i.amountPaise,
      remainingPaise: i.remainingPaise,
      state: i.state === "PAID" ? "PARTIALLY_PAID" : i.state,
      daysOverdue: daysOverdue(i.dueDate, today),
    });
  }
  return items;
}

// ---- Due list ----------------------------------------------------------------------------------------

/** overdue: dueDate < today. upcoming: today ≤ dueDate ≤ today + withinDays. */
export function inDueWindow(
  dueDate: string,
  filter: DueFilter,
  today: string,
  withinDays: number,
): boolean {
  if (filter === "overdue") return dueDate < today;
  return dueDate >= today && dueDate <= addDays(today, withinDays);
}

/** The sort key of the due list: due date, booking number, instalment seq (unique per page set). */
export interface DueKey {
  dueDate: string;
  bookingNumber: string;
  seq: number;
}

export function compareDue(a: DueKey, b: DueKey): number {
  if (a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
  if (a.bookingNumber !== b.bookingNumber) return a.bookingNumber < b.bookingNumber ? -1 : 1;
  return a.seq - b.seq;
}

/** Opaque cursor: base64url of the last key of the previous page. */
export function encodeDueCursor(k: DueKey): string {
  return Buffer.from(JSON.stringify([k.dueDate, k.bookingNumber, k.seq]), "utf8").toString(
    "base64url",
  );
}

/** The key of a cursor this API issued, or null for anything else (only a round trip is accepted). */
export function decodeDueCursor(cursor: string): DueKey | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length !== 3) return null;
  const [dueDate, bookingNumber, seq] = parsed as [unknown, unknown, unknown];
  if (
    typeof dueDate !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) ||
    typeof bookingNumber !== "string" ||
    typeof seq !== "number" ||
    !Number.isInteger(seq) ||
    seq < 1
  ) {
    return null;
  }
  const key = { dueDate, bookingNumber, seq };
  return encodeDueCursor(key) === cursor ? key : null;
}

export function duePageOf(args: {
  today: string;
  items: readonly DueInstalmentItem[];
  nextCursor: string | null;
}): DueInstalmentsPage {
  return dueInstalmentsPageSchema.parse({
    today: args.today,
    items: args.items,
    nextCursor: args.nextCursor,
  });
}
