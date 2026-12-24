/**
 * FIN-007: TCS on overseas tour packages, collected per receipt (D-096). Orchestrator-owned.
 *
 *   GET /bookings/:id/payments/tcs-preview?amountPaise&receivedOn  [finance.create + sensitive.customer_payments]
 *       → tcsPreviewSchema: what the server would collect on a receipt of that amount on that date.
 *
 * FINANCIAL_AND_GST_RULES §5 step 7, §6, T5, T6. Provisional engineering choices until the CA answers §9 Q5
 * (each marked `estimate` while the rule is PENDING_CA):
 *   - Applicability is fixed at acceptance: a booking collects TCS when its accepted quotation version's
 *     TCS notice was COLLECTED_ON_RECEIPT (overseas package with TCS enabled). Nothing else switches it.
 *   - The recorded payment amount is the package money (it counts towards the booking total as before).
 *     TCS is collected IN ADDITION: the customer pays amount + TCS. TCS is not revenue, never counts
 *     towards received/outstanding, and the client never sends a TCS figure.
 *   - When a payment becomes RECEIVED, the TCS TaxRule (taxType TCS, appliesTo OVERSEAS_TOUR_PACKAGE)
 *     effective on its `receivedOn` date is applied (T6: the receipt date picks the rule, not the quote
 *     date): tcsPaise = applyBps(amountPaise, rateBps), half away from zero (@ghar/money). Base = the
 *     receipt amount, as priced (GST-inclusive). No rule on that date → RULE_NOT_CONFIGURED, no amount;
 *     the receipt is still recorded. `estimate` is true unless the rule is APPROVED.
 *   - The result is frozen on the payment (and in its receipt snapshot) and never recomputed.
 *   - A REVERSAL cancels the receipt's TCS (the TCS register shows it as a negative row). A REFUND leaves
 *     the TCS collected unchanged (TCS credit is claimed by the payer; CA §9 Q5/Q6).
 *   - PENDING and FAILED payments carry no TCS (tcs null).
 *   - PAN, the higher no-PAN rate and the quarterly return are out of scope (CA §9 Q5).
 */
import { z } from "zod";
import { calendarDateSchema } from "./common.js";
import type { CrmRoute } from "./crm.js";
import { nonNegativePaiseSchema, percentBpsSchema } from "./money.js";
import { taxRuleCodeSchema } from "./pricing.js";

const positivePaise = nonNegativePaiseSchema.refine((v) => v !== "0", {
  error: "Must be positive",
});

export const PAYMENT_TCS_STATUSES = ["COLLECTED", "RULE_NOT_CONFIGURED"] as const;

/** The TCS frozen on one RECEIVED payment of a TCS booking. */
export const paymentTcsSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("COLLECTED"),
    ruleCode: taxRuleCodeSchema,
    rateBps: percentBpsSchema,
    /** The payment amount. */
    basePaise: positivePaise,
    tcsPaise: nonNegativePaiseSchema,
    /** True while the rule is not APPROVED (PENDING_CA). */
    estimate: z.boolean(),
  }),
  z.strictObject({
    status: z.literal("RULE_NOT_CONFIGURED"),
    basePaise: positivePaise,
  }),
]);
export type PaymentTcs = z.infer<typeof paymentTcsSchema>;

/** Booking-level TCS figures in the collection summary (null for a booking without TCS). */
export const bookingTcsSummarySchema = z.strictObject({
  /** Σ tcsPaise of RECEIVED payments that are not reversed. */
  collectedPaise: nonNegativePaiseSchema,
  /** RECEIVED, non-reversed payments recorded as RULE_NOT_CONFIGURED (staff must follow up with the CA). */
  receiptsWithoutRule: z.number().int().min(0),
  /** True when any counted figure is an estimate. */
  estimate: z.boolean(),
});
export type BookingTcsSummary = z.infer<typeof bookingTcsSummarySchema>;

export const tcsPreviewQuerySchema = z.strictObject({
  amountPaise: positivePaise,
  receivedOn: calendarDateSchema,
});
export type TcsPreviewQuery = z.infer<typeof tcsPreviewQuerySchema>;

export const tcsPreviewSchema = z.strictObject({
  /** The booking collects TCS (fixed at acceptance). */
  applicable: z.boolean(),
  /** Null when not applicable. */
  tcs: paymentTcsSchema.nullable(),
});
export type TcsPreview = z.infer<typeof tcsPreviewSchema>;

export const TCS_ROUTES: readonly CrmRoute[] = Object.freeze([
  { method: "GET", path: "/bookings/:id/payments/tcs-preview", permission: "finance.create" },
]);
