/**
 * FIN-001: customer payments, receipts, refunds and reversals (D-079). Orchestrator-owned.
 *
 *   GET  /bookings/:id/payments  [finance.view]    → bookingPaymentsSchema (collection summary + ledger)
 *   POST /bookings/:id/payments  [finance.create]  → paymentSchema (201; 200 for an idempotent replay)
 *   POST /payments/:id/confirm   [finance.create]  → paymentSchema (PENDING → RECEIVED, receipt number)
 *   POST /payments/:id/fail      [finance.create]  → paymentSchema (PENDING → FAILED, reason)
 *   POST /payments/:id/refunds   [finance.approve] → paymentSchema (REFUND or REVERSAL of one payment)
 *   GET  /payments/:id/receipt   [finance.view]    → application/pdf (RECEIVED payments only)
 *
 * Every route also needs `sensitive.customer_payments` (403 without it) and the booking inside the
 * caller's record scope for the route's finance key (owner/creator/department/assignees of the booking,
 * as for bookings.*); missing, foreign-organisation and out-of-scope bookings or payments: identical 404.
 * No enquiry check: finance staff need not see the enquiry conversation (D-079).
 *
 * Ledger (append-only, D-079):
 *   - A payment is money the customer paid (IN). Status RECEIVED (staff-confirmed) or PENDING (e.g. a
 *     cheque not yet cleared). PENDING → RECEIVED (confirm) or PENDING → FAILED (bounced / entered by
 *     mistake, reason required) are the only changes a payment row ever takes. Amount, method, date,
 *     reference, booking and customer never change; rows are never deleted (database trigger).
 *   - A receipt number (`R-<year>-<seq>`, gapless per organisation) is given when the payment becomes
 *     RECEIVED, together with a frozen receipt snapshot; the PDF is rendered from that snapshot only, so
 *     it never changes when the booking, customer or organisation is later edited. It is a payment
 *     receipt, never a GST tax invoice, and shows no GSTIN, address or registration detail.
 *   - A refund (money returned to the customer, partial or full) or a reversal (the entry was wrong; the
 *     whole remaining amount, only when the payment has no refunds yet) is its own row that references
 *     the original RECEIVED payment, with a mandatory reason, who and when. Refund + reversal amounts of
 *     a payment never exceed its amount (service check under lock + database trigger).
 *   - Staff-recorded entries are manual confirmations: nothing here verifies a bank, UPI or card payment.
 *
 * Collection (computed by the server from persisted rows only; never sent by the client):
 *   receivedPaise    = Σ amount of RECEIVED payments
 *   pendingPaise     = Σ amount of PENDING payments            (informational; never counted as collected)
 *   refundedPaise    = Σ amount of REFUND rows
 *   reversedPaise    = Σ amount of REVERSAL rows
 *   netReceivedPaise = receivedPaise − refundedPaise − reversedPaise
 *   outstandingPaise = totalPaise − netReceivedPaise, or 0 when the booking is CANCELLED (nothing is due)
 *   status: PAID when netReceived ≥ total; PARTIALLY_PAID when 0 < netReceived < total; REFUNDED when
 *           netReceived = 0 and refundedPaise > 0; UNPAID otherwise.
 *   (FIN-006, D-094: a CANCELLED booking is REFUNDED once any refund exists.)
 * Recording a payment is refused (422 `exceeds_outstanding`) when amount + pending + netReceived would
 * exceed the booking total; so netReceived never exceeds the total (no overpayment). The accepted
 * quotation total of the booking is the baseline and is never changed by any payment.
 *
 * Booking state: no new payment on a CANCELLED booking (422 `booking_cancelled`); confirming a pending
 * payment, refunds and reversals stay allowed whatever the booking status.
 *
 * Duplicates: every create carries a client-generated `idempotencyKey` (unique per organisation). The same
 * key with the same body returns the existing row (200); with a different body 422 `idempotency_key_reused`.
 * Concurrent requests on one booking are serialised by the booking row lock.
 *
 * Audit (same transaction; ids and codes only): PAYMENT_RECORDED, PAYMENT_CONFIRMED, PAYMENT_FAILED,
 * PAYMENT_REFUNDED, PAYMENT_REVERSED; sensitive reads PAYMENTS_VIEWED (ledger) and PAYMENT_RECEIPT_DOWNLOADED.
 * Booking and customer views carry no payment field at all.
 */
import { z } from "zod";
import { bookingNumberSchema, bookingStatusSchema } from "./booking-status.js";
import { calendarDateSchema, idSchema, instantSchema } from "./common.js";
import type { CrmRoute } from "./crm.js";
import { cancellationSettlementSchema } from "./cancellations.js";
import { employeeRefSchema } from "./customers.js";
import { nonNegativePaiseSchema } from "./money.js";
import { bookingTcsSummarySchema, paymentTcsSchema } from "./tcs.js";

export const PAYMENT_METHODS = ["CASH", "BANK_TRANSFER", "UPI", "CARD", "CHEQUE", "OTHER"] as const;
export const paymentMethodSchema = z.enum(PAYMENT_METHODS);
export type PaymentMethod = z.infer<typeof paymentMethodSchema>;

export const PAYMENT_STATUSES = ["PENDING", "RECEIVED", "FAILED"] as const;
export const paymentStatusSchema = z.enum(PAYMENT_STATUSES);
export type PaymentStatus = z.infer<typeof paymentStatusSchema>;

export const PAYMENT_RETURN_KINDS = ["REFUND", "REVERSAL"] as const;
export const paymentReturnKindSchema = z.enum(PAYMENT_RETURN_KINDS);
export type PaymentReturnKind = z.infer<typeof paymentReturnKindSchema>;

export const COLLECTION_STATUSES = ["UNPAID", "PARTIALLY_PAID", "PAID", "REFUNDED"] as const;
export const collectionStatusSchema = z.enum(COLLECTION_STATUSES);
export type CollectionStatus = z.infer<typeof collectionStatusSchema>;

export const PAYMENT_BUSINESS_RULE_CODES = [
  "booking_cancelled",
  "exceeds_outstanding",
  "payment_not_pending",
  "payment_not_received",
  "exceeds_refundable",
  "reversal_after_refund",
  "date_in_future",
  "idempotency_key_reused",
] as const;
export type PaymentBusinessRuleCode = (typeof PAYMENT_BUSINESS_RULE_CODES)[number];

export const receiptNumberSchema = z.string().regex(/^R-\d{4}-\d{4,}$/);

/** A positive paise amount (no zero payments or refunds). */
export const positivePaiseSchema = nonNegativePaiseSchema.refine((v) => v !== "0", {
  error: "Amount must be greater than zero",
});

const reference = z.string().trim().min(1).max(100);
const note = z.string().trim().min(1).max(1000);
const reason = z.string().trim().min(5).max(1000);
/** Client-generated, one per submit attempt; retries of the same submit reuse it. */
export const idempotencyKeySchema = z.uuid();

// ---- Requests --------------------------------------------------------------------------------------

/** No total, balance or status from the client: the server computes them (`paidOn` not in the future). */
export const recordPaymentRequestSchema = z.strictObject({
  idempotencyKey: idempotencyKeySchema,
  amountPaise: positivePaiseSchema,
  method: paymentMethodSchema,
  /** RECEIVED: the money is in (manually confirmed). PENDING: e.g. a cheque awaiting clearance. */
  status: z.enum(["RECEIVED", "PENDING"]),
  paidOn: calendarDateSchema,
  reference: reference.optional(),
  note: note.optional(),
});
export type RecordPaymentRequest = z.infer<typeof recordPaymentRequestSchema>;

export const confirmPaymentRequestSchema = z.strictObject({
  /** The day the money actually arrived (e.g. cheque cleared); not in the future. */
  receivedOn: calendarDateSchema,
});
export type ConfirmPaymentRequest = z.infer<typeof confirmPaymentRequestSchema>;

export const failPaymentRequestSchema = z.strictObject({ reason });
export type FailPaymentRequest = z.infer<typeof failPaymentRequestSchema>;

/**
 * REFUND: `amountPaise` (≤ the payment's refundable remainder), how it was returned, when, reason.
 * REVERSAL: no amount (the whole payment is reversed; refused once it has refunds), reason only.
 */
export const paymentReturnRequestSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("REFUND"),
    idempotencyKey: idempotencyKeySchema,
    amountPaise: positivePaiseSchema,
    method: paymentMethodSchema,
    returnedOn: calendarDateSchema,
    reference: reference.optional(),
    reason,
  }),
  z.strictObject({
    kind: z.literal("REVERSAL"),
    idempotencyKey: idempotencyKeySchema,
    reason,
  }),
]);
export type PaymentReturnRequest = z.infer<typeof paymentReturnRequestSchema>;

// ---- Views -----------------------------------------------------------------------------------------

export const paymentReturnSchema = z.strictObject({
  id: idSchema,
  kind: paymentReturnKindSchema,
  amountPaise: positivePaiseSchema,
  /** REFUND only. */
  method: paymentMethodSchema.nullable(),
  /** REFUND: the day the money went back; REVERSAL: null. */
  returnedOn: calendarDateSchema.nullable(),
  reference: z.string().nullable(),
  reason: z.string(),
  recordedBy: employeeRefSchema,
  recordedAt: instantSchema,
});
export type PaymentReturn = z.infer<typeof paymentReturnSchema>;

export const paymentSchema = z.strictObject({
  id: idSchema,
  bookingId: idSchema,
  customerId: idSchema,
  status: paymentStatusSchema,
  /** Set once RECEIVED; never for PENDING or FAILED. */
  receiptNumber: receiptNumberSchema.nullable(),
  amountPaise: positivePaiseSchema,
  method: paymentMethodSchema,
  paidOn: calendarDateSchema,
  /** RECEIVED only: the day the money arrived (equals paidOn unless confirmed later). */
  receivedOn: calendarDateSchema.nullable(),
  reference: z.string().nullable(),
  note: z.string().nullable(),
  recordedBy: employeeRefSchema,
  recordedAt: instantSchema,
  confirmedBy: employeeRefSchema.nullable(),
  confirmedAt: instantSchema.nullable(),
  failedBy: employeeRefSchema.nullable(),
  failedAt: instantSchema.nullable(),
  failureReason: z.string().nullable(),
  /** amount − Σ returns for RECEIVED payments; "0" otherwise. Server-computed. */
  refundablePaise: nonNegativePaiseSchema,
  returns: z.array(paymentReturnSchema),
  /** FIN-007 (D-096): RECEIVED payments of a TCS booking; null otherwise. Frozen when received. */
  tcs: paymentTcsSchema.nullable(),
});
export type Payment = z.infer<typeof paymentSchema>;

export const collectionSummarySchema = z.strictObject({
  totalPaise: nonNegativePaiseSchema,
  receivedPaise: nonNegativePaiseSchema,
  pendingPaise: nonNegativePaiseSchema,
  refundedPaise: nonNegativePaiseSchema,
  reversedPaise: nonNegativePaiseSchema,
  netReceivedPaise: nonNegativePaiseSchema,
  outstandingPaise: nonNegativePaiseSchema,
  status: collectionStatusSchema,
  /** FIN-007 (D-096): TCS collected in addition to the amounts above; null for a booking without TCS. */
  tcs: bookingTcsSummarySchema.nullable(),
});
export type CollectionSummary = z.infer<typeof collectionSummarySchema>;

export const bookingPaymentsSchema = z.strictObject({
  bookingId: idSchema,
  bookingNumber: bookingNumberSchema,
  bookingStatus: bookingStatusSchema,
  summary: collectionSummarySchema,
  /** Oldest first (recordedAt, id). */
  payments: z.array(paymentSchema),
  /** Computed for the caller: finance.create (record/confirm/fail) and finance.approve (returns). */
  canRecord: z.boolean(),
  canReturn: z.boolean(),
  /** FIN-006 (D-094): the latest cancellation settlement of a CANCELLED booking; null until set. */
  cancellation: cancellationSettlementSchema.nullable(),
  /** finance.approve and the booking is CANCELLED. */
  canSettleCancellation: z.boolean(),
});
export type BookingPayments = z.infer<typeof bookingPaymentsSchema>;

/**
 * Frozen at the moment the receipt number is given; the PDF shows exactly this. Organisation names only
 * (no GSTIN, address or registration detail: not verified for receipts, D-079).
 */
export const receiptSnapshotSchema = z.strictObject({
  receiptNumber: receiptNumberSchema,
  issuedAt: instantSchema,
  organization: z.strictObject({ legalName: z.string(), tradeName: z.string().nullable() }),
  customerName: z.string(),
  bookingNumber: bookingNumberSchema,
  amountPaise: positivePaiseSchema,
  method: paymentMethodSchema,
  receivedOn: calendarDateSchema,
  reference: z.string().nullable(),
  recordedByName: z.string(),
  /** FIN-007 (D-096): present for a TCS booking; absent on receipts issued before FIN-007 or without TCS. */
  tcs: paymentTcsSchema.optional(),
});
export type ReceiptSnapshot = z.infer<typeof receiptSnapshotSchema>;

// ---- Routes ----------------------------------------------------------------------------------------

export const PAYMENT_ROUTES: readonly CrmRoute[] = Object.freeze([
  { method: "GET", path: "/bookings/:id/payments", permission: "finance.view" },
  { method: "POST", path: "/bookings/:id/payments", permission: "finance.create" },
  { method: "POST", path: "/payments/:id/confirm", permission: "finance.create" },
  { method: "POST", path: "/payments/:id/fail", permission: "finance.create" },
  { method: "POST", path: "/payments/:id/refunds", permission: "finance.approve" },
  { method: "GET", path: "/payments/:id/receipt", permission: "finance.view" },
]);

/** Keys that must never appear in a booking or customer view (leak guard for tests; FIN-002 adds schedule keys). */
export const PAYMENT_VIEW_KEY =
  /(payment(?!Terms)|receipt|refund|reversal|outstanding|collect|received|netReceived|instal|overdue|nextDue|schedul)/i;
