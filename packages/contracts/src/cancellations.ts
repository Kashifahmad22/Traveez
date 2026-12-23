/**
 * FIN-006: cancellation settlement (D-094). Orchestrator-owned.
 *
 *   POST /bookings/:id/cancellation-settlement  [finance.approve + sensitive.customer_payments]
 *        body setCancellationSettlementRequestSchema → bookingPaymentsSchema (payments.ts)
 *
 * FINANCIAL_AND_GST_RULES T13: a cancelled booking keeps a cancellation charge out of the money
 * received; the rest goes back to the customer through the existing FIN-001 refunds.
 *
 * - Only a CANCELLED booking (422 `booking_not_cancelled`). The charge is integer paise, 0 allowed, at
 *   most the booking total (422 `charge_exceeds_total`), with a reason (5–500).
 * - Each call appends a revision (1, 2, …); the latest applies, earlier ones stay as history (never
 *   edited or deleted). `expectedRevision` is the revision being replaced (0 for the first); another
 *   value answers 409 `VERSION_CONFLICT`, so two people cannot overwrite each other silently.
 * - The payments view (GET /bookings/:id/payments) gains `cancellation` (null until set) computed by
 *   `cancellationSettlement(netReceived, charge)` on persisted rows, and `canSettleCancellation`.
 * - With a settlement in place, a REFUND that would take net received below the charge is refused
 *   (422 `exceeds_refund_due`); a REVERSAL (a wrong entry) is still allowed. Without a settlement,
 *   refunds on a cancelled booking behave as in FIN-001.
 * - Collection status of a CANCELLED booking: REFUNDED once any refund exists (T13's "refunded,
 *   partial": netReceived then shows what was kept); otherwise the FIN-001 rule. Outstanding stays 0.
 * - Credit notes are not issued here: whether and how a cancellation charge is invoiced is a CA question
 *   (FINANCIAL_AND_GST_RULES §9); the existing credit-note action (FIN-004) stays available.
 * - Audit BOOKING_CANCELLATION_SETTLED with the revision, charge and reason.
 */
import { z } from "zod";
import { instantSchema } from "./common.js";
import type { CrmRoute } from "./crm.js";
import { employeeRefSchema } from "./customers.js";
import { nonNegativePaiseSchema } from "./money.js";

export const CANCELLATION_SETTLEMENT_STATUSES = ["REFUND_DUE", "CHARGE_DUE", "SETTLED"] as const;
export const cancellationSettlementStatusSchema = z.enum(CANCELLATION_SETTLEMENT_STATUSES);
export type CancellationSettlementStatus = z.infer<typeof cancellationSettlementStatusSchema>;

export const CANCELLATION_BUSINESS_RULE_CODES = [
  "booking_not_cancelled",
  "charge_exceeds_total",
  "exceeds_refund_due",
] as const;
export type CancellationBusinessRuleCode = (typeof CANCELLATION_BUSINESS_RULE_CODES)[number];

export interface CancellationSettlementFigures {
  retainedPaise: bigint;
  refundDuePaise: bigint;
  chargeDuePaise: bigint;
  status: CancellationSettlementStatus;
}

/** What is kept, what goes back and what is still owed, from net received and the charge. */
export function cancellationSettlement(
  netReceivedPaise: bigint,
  chargePaise: bigint,
): CancellationSettlementFigures {
  if (netReceivedPaise < 0n || chargePaise < 0n) throw new Error("Negative amount");
  const refundDuePaise = netReceivedPaise > chargePaise ? netReceivedPaise - chargePaise : 0n;
  const chargeDuePaise = chargePaise > netReceivedPaise ? chargePaise - netReceivedPaise : 0n;
  const status: CancellationSettlementStatus =
    refundDuePaise > 0n ? "REFUND_DUE" : chargeDuePaise > 0n ? "CHARGE_DUE" : "SETTLED";
  return {
    retainedPaise: netReceivedPaise - refundDuePaise,
    refundDuePaise,
    chargeDuePaise,
    status,
  };
}

export const setCancellationSettlementRequestSchema = z.strictObject({
  chargePaise: nonNegativePaiseSchema,
  reason: z.string().trim().min(5).max(500),
  expectedRevision: z.number().int().min(0),
});
export type SetCancellationSettlementRequest = z.infer<
  typeof setCancellationSettlementRequestSchema
>;

export const cancellationSettlementSchema = z.strictObject({
  revision: z.number().int().min(1),
  chargePaise: nonNegativePaiseSchema,
  retainedPaise: nonNegativePaiseSchema,
  refundDuePaise: nonNegativePaiseSchema,
  chargeDuePaise: nonNegativePaiseSchema,
  status: cancellationSettlementStatusSchema,
  reason: z.string(),
  setBy: employeeRefSchema,
  setAt: instantSchema,
});
export type CancellationSettlement = z.infer<typeof cancellationSettlementSchema>;

export const CANCELLATION_ROUTES: readonly CrmRoute[] = Object.freeze([
  { method: "POST", path: "/bookings/:id/cancellation-settlement", permission: "finance.approve" },
]);
