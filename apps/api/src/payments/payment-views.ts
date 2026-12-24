/**
 * Views of customer payments (FIN-001-BE, D-079). Built from persisted rows only; the collection summary and
 * the refundable remainder come from ./collection (the one place the formulas live). Every view passes the
 * strict contract schema before it leaves the server, and amounts are strings (integer paise).
 */
import {
  type BookingPayments,
  type BookingStatus,
  type CancellationSettlement,
  cancellationSettlement,
  type Payment,
  type PaymentMethod,
  type PaymentReturnKind,
  type PaymentStatus,
  bookingPaymentsSchema,
  paymentSchema,
} from "@ghar/contracts";
import type { Prisma } from "../generated/prisma/client";
import { collectionOf, refundableOf } from "./collection";
import { type TcsLedgerRow, tcsOfColumns, tcsSummaryOf, tcsView } from "./tcs";

/** Payments oldest first (recordedAt, id); their returns oldest first. */
export const PAYMENT_INCLUDE = {
  recordedBy: { select: { id: true, name: true } },
  confirmedBy: { select: { id: true, name: true } },
  failedBy: { select: { id: true, name: true } },
  returns: {
    orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
    include: { recordedBy: { select: { id: true, name: true } } },
  },
} satisfies Prisma.CustomerPaymentInclude;

export type PaymentRow = Prisma.CustomerPaymentGetPayload<{ include: typeof PAYMENT_INCLUDE }>;

const iso = (d: Date): string => d.toISOString();
const day = (d: Date | null): string | null => (d === null ? null : d.toISOString().slice(0, 10));
const ref = (e: { id: string; name: string } | null) =>
  e === null ? null : { employeeId: e.id, name: e.name };

/** The payment as the contract shows it (strict; server-computed refundable remainder and frozen TCS). */
export function paymentOf(row: PaymentRow): Payment {
  const tcs = tcsOfColumns(row);
  const refundable = refundableOf({
    status: row.status as PaymentStatus,
    amountPaise: row.amountPaise,
    returns: row.returns.map((r) => ({
      kind: r.kind as PaymentReturnKind,
      amountPaise: r.amountPaise,
    })),
  });
  return paymentSchema.parse({
    id: row.id,
    bookingId: row.bookingId,
    customerId: row.customerId,
    status: row.status,
    receiptNumber: row.receiptNumber,
    amountPaise: row.amountPaise.toString(),
    method: row.method,
    paidOn: day(row.paidOn),
    receivedOn: day(row.receivedOn),
    reference: row.reference,
    note: row.note,
    recordedBy: ref(row.recordedBy),
    recordedAt: iso(row.recordedAt),
    confirmedBy: ref(row.confirmedBy),
    confirmedAt: row.confirmedAt === null ? null : iso(row.confirmedAt),
    failedBy: ref(row.failedBy),
    failedAt: row.failedAt === null ? null : iso(row.failedAt),
    failureReason: row.failureReason,
    refundablePaise: refundable.toString(),
    tcs: tcs === null ? null : tcsView(tcs),
    returns: row.returns.map((r) => ({
      id: r.id,
      kind: r.kind,
      amountPaise: r.amountPaise.toString(),
      method: r.method,
      returnedOn: day(r.returnedOn),
      reference: r.reference,
      reason: r.reason,
      recordedBy: ref(r.recordedBy),
      recordedAt: iso(r.recordedAt),
    })),
  });
}

/** The latest cancellation settlement row of a booking (FIN-006), as read from the database. */
export interface SettlementRow {
  revision: number;
  chargePaise: bigint;
  reason: string;
  setAt: Date;
  setBy: { id: string; name: string };
}

/**
 * The settlement as the contract shows it: figures from the one pure `cancellationSettlement` (D-094), applied
 * to the net received of the ledger. Nothing is stored; the view is recomputed on every read.
 */
export function cancellationOf(
  row: SettlementRow,
  netReceivedPaise: bigint,
): CancellationSettlement {
  const f = cancellationSettlement(netReceivedPaise, row.chargePaise);
  return {
    revision: row.revision,
    chargePaise: row.chargePaise.toString(),
    retainedPaise: f.retainedPaise.toString(),
    refundDuePaise: f.refundDuePaise.toString(),
    chargeDuePaise: f.chargeDuePaise.toString(),
    status: f.status,
    reason: row.reason,
    setBy: { employeeId: row.setBy.id, name: row.setBy.name },
    setAt: iso(row.setAt),
  };
}

/** The booking's collection page: summary (server formulas), ledger (oldest first), settlement and rights. */
export function bookingPaymentsOf(
  booking: { id: string; number: string; status: BookingStatus; totalPaise: bigint },
  rows: readonly PaymentRow[],
  rights: { canRecord: boolean; canReturn: boolean; canSettleCancellation: boolean },
  settlement: SettlementRow | null,
  tcsApplicable: boolean,
): BookingPayments {
  const ledgerTcs: TcsLedgerRow[] = rows.map((r) => ({
    status: r.status as PaymentStatus,
    tcs: tcsOfColumns(r),
    reversed: r.returns.some((x) => x.kind === "REVERSAL"),
  }));
  const collection = collectionOf(
    booking.totalPaise,
    booking.status,
    rows.map((r) => ({
      status: r.status as PaymentStatus,
      amountPaise: r.amountPaise,
      returns: r.returns.map((x) => ({
        kind: x.kind as PaymentReturnKind,
        amountPaise: x.amountPaise,
      })),
    })),
  );
  const summary = { ...collection, tcs: tcsSummaryOf(ledgerTcs, tcsApplicable) };
  return bookingPaymentsSchema.parse({
    bookingId: booking.id,
    bookingNumber: booking.number,
    bookingStatus: booking.status,
    summary,
    payments: rows.map(paymentOf),
    cancellation:
      settlement === null ? null : cancellationOf(settlement, BigInt(summary.netReceivedPaise)),
    canRecord: rights.canRecord,
    canReturn: rights.canReturn,
    canSettleCancellation: rights.canSettleCancellation,
  });
}

/**
 * The status a payment row was submitted with, for idempotent replays. A PENDING or FAILED row was submitted
 * PENDING (FAILED comes only from PENDING). A RECEIVED row was submitted RECEIVED when it was recorded as
 * received (confirmation stamped at the same instant as the record), otherwise it was confirmed from PENDING.
 */
export function submittedStatusOf(row: {
  status: PaymentStatus;
  recordedAt: Date;
  confirmedAt: Date | null;
}): PaymentStatus {
  if (row.status !== "RECEIVED") return "PENDING";
  return row.confirmedAt !== null && row.confirmedAt.getTime() === row.recordedAt.getTime()
    ? "RECEIVED"
    : "PENDING";
}

/** Whether a stored payment is the one a submit body describes (replay check; no amount is compared as float). */
export function samePaymentRequest(
  row: {
    bookingId: string;
    amountPaise: bigint;
    method: PaymentMethod;
    paidOn: Date;
    reference: string | null;
    note: string | null;
    status: PaymentStatus;
    recordedAt: Date;
    confirmedAt: Date | null;
  },
  body: {
    amountPaise: string;
    method: PaymentMethod;
    paidOn: string;
    status: "RECEIVED" | "PENDING";
    reference?: string | undefined;
    note?: string | undefined;
  },
  bookingId: string,
): boolean {
  return (
    row.bookingId === bookingId &&
    row.amountPaise === BigInt(body.amountPaise) &&
    row.method === body.method &&
    day(row.paidOn) === body.paidOn &&
    submittedStatusOf(row) === body.status &&
    row.reference === (body.reference ?? null) &&
    row.note === (body.note ?? null)
  );
}

/** Whether a stored return is the one a refund or reversal body describes (replay check). */
export function sameReturnRequest(
  row: {
    paymentId: string;
    kind: PaymentReturnKind;
    amountPaise: bigint;
    method: PaymentMethod | null;
    returnedOn: Date | null;
    reference: string | null;
    reason: string;
  },
  body:
    | {
        kind: "REFUND";
        amountPaise: string;
        method: PaymentMethod;
        returnedOn: string;
        reference?: string | undefined;
        reason: string;
      }
    | { kind: "REVERSAL"; reason: string },
  paymentId: string,
  paymentAmount: bigint,
): boolean {
  if (row.paymentId !== paymentId || row.kind !== body.kind || row.reason !== body.reason) {
    return false;
  }
  if (body.kind === "REVERSAL") return row.amountPaise === paymentAmount;
  return (
    row.amountPaise === BigInt(body.amountPaise) &&
    row.method === body.method &&
    day(row.returnedOn) === body.returnedOn &&
    row.reference === (body.reference ?? null)
  );
}
