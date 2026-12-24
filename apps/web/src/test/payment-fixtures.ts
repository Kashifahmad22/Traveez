import {
  bookingPaymentsSchema,
  cancellationSettlementSchema,
  tcsPreviewSchema,
  paymentSchema,
  type BookingPayments,
  type CancellationSettlement,
  type CollectionSummary,
  type Payment,
  type PaymentReturn,
  paymentReturnSchema,
  paymentTcsSchema,
  type TcsPreview,
  type PaymentTcs,
  type BookingTcsSummary,
} from "@ghar/contracts";
import { uid } from "./admin-fixtures";
import { BOOKING_NUMBER, BOOKING_ONE } from "./booking-fixtures";
import { CUSTOMER_ONE } from "./customer-fixtures";
import { IDS } from "./fixtures";

/**
 * FIN-001 payment fixtures. Every object is built through the contract schema, so a fixture that drifts from
 * packages/contracts/src/payments.ts fails here first. Amounts are the paise strings the API would return; the
 * figures are consistent with the server formulas (net = received - refunds - reversals), but the UI never checks that.
 */
export const PAYMENT_RECEIVED_ID = uid(0x8401);
export const PAYMENT_REFUNDED_ID = uid(0x8402);
export const PAYMENT_PENDING_ID = uid(0x8403);
export const PAYMENT_FAILED_ID = uid(0x8404);
export const RETURN_REFUND_ID = uid(0x8411);

export const PAYMENT_TEST_TIME = "2026-12-09T06:00:00.000Z";
export const RECORDED_BY = { employeeId: IDS.employee, name: "Asha Verma" };
export const CONFIRMED_BY = { employeeId: IDS.employee, name: "Ravi Kumar" };

/** Accepted total of the default fixture booking: ₹12,000.00. */
export const TOTAL_PAISE = "1200000";

export function paymentReturn(overrides: Partial<PaymentReturn> = {}): PaymentReturn {
  return paymentReturnSchema.parse({
    id: RETURN_REFUND_ID,
    kind: "REFUND",
    amountPaise: "100000",
    method: "BANK_TRANSFER",
    returnedOn: "2026-12-09",
    reference: null,
    reason: "Customer changed the travel dates",
    recordedBy: RECORDED_BY,
    recordedAt: PAYMENT_TEST_TIME,
    ...overrides,
  });
}

/** A RECEIVED payment with a receipt and nothing returned yet: refundable equals its amount. */
export function receivedPayment(overrides: Partial<Payment> = {}): Payment {
  return paymentSchema.parse({
    id: PAYMENT_RECEIVED_ID,
    bookingId: BOOKING_ONE,
    customerId: CUSTOMER_ONE,
    status: "RECEIVED",
    receiptNumber: "R-2026-0001",
    amountPaise: "500000",
    method: "UPI",
    paidOn: "2026-12-08",
    receivedOn: "2026-12-08",
    reference: "UTR408812345678",
    note: null,
    recordedBy: RECORDED_BY,
    recordedAt: "2026-12-08T05:00:00.000Z",
    confirmedBy: null,
    confirmedAt: null,
    failedBy: null,
    failedAt: null,
    failureReason: null,
    refundablePaise: "500000",
    returns: [],
    tcs: null,
    ...overrides,
  });
}

/** A RECEIVED payment with one refund of ₹1,000.00: refundable is what the server says is left. */
export function refundedPayment(overrides: Partial<Payment> = {}): Payment {
  return receivedPayment({
    id: PAYMENT_REFUNDED_ID,
    receiptNumber: "R-2026-0002",
    amountPaise: "300000",
    reference: null,
    paidOn: "2026-12-08",
    recordedAt: "2026-12-08T06:00:00.000Z",
    refundablePaise: "200000",
    returns: [paymentReturn()],
    ...overrides,
  });
}

export function pendingPayment(overrides: Partial<Payment> = {}): Payment {
  return receivedPayment({
    id: PAYMENT_PENDING_ID,
    status: "PENDING",
    receiptNumber: null,
    amountPaise: "200000",
    method: "CHEQUE",
    paidOn: "2026-12-09",
    receivedOn: null,
    reference: "CHQ 004412",
    recordedAt: "2026-12-09T04:00:00.000Z",
    refundablePaise: "0",
    returns: [],
    tcs: null,
    ...overrides,
  });
}

export function failedPayment(overrides: Partial<Payment> = {}): Payment {
  return receivedPayment({
    id: PAYMENT_FAILED_ID,
    status: "FAILED",
    receiptNumber: null,
    amountPaise: "50000",
    paidOn: "2026-12-09",
    receivedOn: null,
    reference: null,
    recordedAt: "2026-12-09T06:00:00.000Z",
    failedBy: CONFIRMED_BY,
    failedAt: "2026-12-09T07:00:00.000Z",
    failureReason: "Entered against the wrong booking",
    refundablePaise: "0",
    returns: [],
    tcs: null,
    ...overrides,
  });
}

export function collectionSummary(overrides: Partial<CollectionSummary> = {}): CollectionSummary {
  return {
    totalPaise: TOTAL_PAISE,
    receivedPaise: "800000",
    pendingPaise: "200000",
    refundedPaise: "100000",
    reversedPaise: "0",
    netReceivedPaise: "700000",
    outstandingPaise: "500000",
    status: "PARTIALLY_PAID",
    tcs: null,
    ...overrides,
  };
}

/** Default ledger: received, refunded, pending, failed (oldest first, as the server orders it). */
export function bookingPayments(overrides: Partial<BookingPayments> = {}): BookingPayments {
  return bookingPaymentsSchema.parse({
    bookingId: BOOKING_ONE,
    bookingNumber: BOOKING_NUMBER,
    bookingStatus: "CONFIRMED",
    summary: collectionSummary(),
    payments: [receivedPayment(), refundedPayment(), pendingPayment(), failedPayment()],
    canRecord: true,
    canReturn: true,
    cancellation: null,
    canSettleCancellation: false,
    ...overrides,
  });
}

/**
 * A cancellation settlement (FIN-006). Defaults: revision 1, a ₹2,000.00 charge on the ₹5,000.00 net received in
 * cancelledBookingPayments, so ₹3,000.00 is refund due and nothing is owed (REFUND_DUE). The figures are the server's;
 * the UI does not check them.
 */
export function cancellationSettlement(
  overrides: Partial<CancellationSettlement> = {},
): CancellationSettlement {
  return cancellationSettlementSchema.parse({
    revision: 1,
    chargePaise: "200000",
    retainedPaise: "200000",
    refundDuePaise: "300000",
    chargeDuePaise: "0",
    status: "REFUND_DUE",
    reason: "Customer cancelled before travel",
    setBy: CONFIRMED_BY,
    setAt: "2026-12-10T05:30:00.000Z",
    ...overrides,
  });
}

/** A cancelled booking: nothing is due, but confirming and refunds stay open (server flags say so). */
export function cancelledBookingPayments(
  overrides: Partial<BookingPayments> = {},
): BookingPayments {
  return bookingPayments({
    bookingStatus: "CANCELLED",
    summary: collectionSummary({ outstandingPaise: "0", status: "PARTIALLY_PAID" }),
    payments: [receivedPayment()],
    ...overrides,
  });
}

// ---- FIN-007 (D-096): TCS on overseas-package receipts ----------------------------------------------------

export const TCS_COLLECTED_ID = uid(0x8602);
export const TCS_RULE_MISSING_ID = uid(0x8603);
/** The TCS rule effective on the receipt date, provisional until the CA confirms it (PENDING_CA). */
export const TCS_RULE_CODE = "TCS_OVERSEAS_TOUR_PACKAGE_2026";

/** A COLLECTED TCS of ₹2,000.00 on a ₹1,00,000.00 receipt at 2%, estimate while the rule is PENDING_CA. */
export function tcsCollected(overrides: Record<string, unknown> = {}): PaymentTcs {
  return paymentTcsSchema.parse({
    status: "COLLECTED",
    ruleCode: TCS_RULE_CODE,
    rateBps: 200,
    basePaise: "10000000",
    tcsPaise: "200000",
    estimate: true,
    ...overrides,
  });
}

/** A RECEIVED TCS booking payment: ₹1,00,000.00 with its frozen TCS of ₹2,000.00. */
export function overseasCollectedPayment(overrides: Partial<Payment> = {}): Payment {
  return receivedPayment({
    id: TCS_COLLECTED_ID,
    receiptNumber: "R-2026-0003",
    amountPaise: "10000000",
    method: "BANK_TRANSFER",
    reference: "UTR500100200300",
    paidOn: "2026-12-05",
    receivedOn: "2026-12-05",
    recordedAt: "2026-12-05T05:00:00.000Z",
    refundablePaise: "10000000",
    returns: [],
    tcs: tcsCollected(),
    ...overrides,
  });
}

/** A RECEIVED TCS booking payment with no TCS rule on its receipt date (RULE_NOT_CONFIGURED). */
export function overseasRuleMissingPayment(overrides: Partial<Payment> = {}): Payment {
  return receivedPayment({
    id: TCS_RULE_MISSING_ID,
    receiptNumber: "R-2026-0004",
    amountPaise: "5000000",
    method: "UPI",
    reference: "UPI9988",
    paidOn: "2026-12-06",
    receivedOn: "2026-12-06",
    recordedAt: "2026-12-06T05:00:00.000Z",
    refundablePaise: "5000000",
    returns: [],
    tcs: { status: "RULE_NOT_CONFIGURED", basePaise: "5000000" },
    ...overrides,
  });
}

/** Overseas booking: ₹2,00,000.00 total, a COLLECTED and a RULE_NOT_CONFIGURED receipt. TCS is not in received. */
export function overseasBookingPayments(
  overrides: Partial<BookingPayments> = {},
  tcs: Partial<BookingTcsSummary> = {},
): BookingPayments {
  const tcsSummary: BookingTcsSummary = {
    collectedPaise: "200000",
    receiptsWithoutRule: 1,
    estimate: true,
    ...tcs,
  };
  return bookingPaymentsSchema.parse({
    bookingId: BOOKING_ONE,
    bookingNumber: BOOKING_NUMBER,
    bookingStatus: "CONFIRMED",
    summary: {
      totalPaise: "20000000",
      receivedPaise: "15000000",
      pendingPaise: "0",
      refundedPaise: "0",
      reversedPaise: "0",
      netReceivedPaise: "15000000",
      outstandingPaise: "5000000",
      status: "PARTIALLY_PAID",
      tcs: tcsSummary,
    },
    payments: [overseasCollectedPayment(), overseasRuleMissingPayment()],
    canRecord: true,
    canReturn: true,
    cancellation: null,
    canSettleCancellation: false,
    ...overrides,
  });
}

/** Preview answer for a TCS booking: applicable, COLLECTED, provisional. */
export function tcsPreviewCollected(overrides: Record<string, unknown> = {}): TcsPreview {
  return tcsPreviewSchema.parse({ applicable: true, tcs: tcsCollected(overrides) });
}

/** Preview answer for a TCS booking with no rule on the receipt date. */
export function tcsPreviewRuleMissing(basePaise = "5000000"): TcsPreview {
  return tcsPreviewSchema.parse({
    applicable: true,
    tcs: { status: "RULE_NOT_CONFIGURED", basePaise },
  });
}

/** Preview answer for a booking that does not collect TCS. */
export function tcsPreviewNotApplicable(): TcsPreview {
  return tcsPreviewSchema.parse({ applicable: false, tcs: null });
}
