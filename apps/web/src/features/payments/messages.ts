import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import { ApiError } from "@/lib/api/errors";
import { PAYMENT_BUSINESS_RULE_CODES, type PaymentBusinessRuleCode } from "@ghar/contracts";

export const PAYMENT_FORBIDDEN_MESSAGE = "You do not have permission to make this change.";
export const PAYMENT_NOT_FOUND_MESSAGE = "Payment not found or not available to you.";

/** Every PAYMENT_BUSINESS_RULE_CODES entry, in plain words (exhaustive by type). Server text is never shown raw. */
const RULE_MESSAGES: Record<PaymentBusinessRuleCode, string> = {
  booking_cancelled: "This booking is cancelled, so no new payment can be recorded.",
  exceeds_outstanding:
    "This amount is more than the balance still due on the booking, counting pending entries. Check the amount.",
  payment_not_pending:
    "This payment is no longer pending, so it cannot be changed this way. Reload to see its latest status.",
  payment_not_received:
    "This payment is not received yet, so it cannot be refunded or reversed. Reload to see its latest status.",
  exceeds_refundable:
    "This refund is more than the amount still refundable on this payment. Reload to see the latest figures.",
  reversal_after_refund:
    "This payment already has a refund, so it cannot be reversed. Refund the amount instead.",
  date_in_future: "The date cannot be in the future. Check the date.",
  idempotency_key_reused:
    "This entry clashes with an earlier submission with different details. Close the dialog and enter it again.",
};

export function paymentRuleCode(error: unknown): PaymentBusinessRuleCode | undefined {
  if (!(error instanceof ApiError)) return undefined;
  const found = error.fieldErrors.find(
    (f) => f.path === "" && (PAYMENT_BUSINESS_RULE_CODES as readonly string[]).includes(f.code),
  );
  return found ? (found.code as PaymentBusinessRuleCode) : undefined;
}

/** Plain-words message for a failed payment write. */
export function paymentMutationMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return GENERIC_ERROR_MESSAGE;
  if (error.status === 403) return PAYMENT_FORBIDDEN_MESSAGE;
  if (error.status === 404) return PAYMENT_NOT_FOUND_MESSAGE;
  const rule = paymentRuleCode(error);
  if (rule) return RULE_MESSAGES[rule];
  if (error.code === "IDEMPOTENCY_CONFLICT") return RULE_MESSAGES.idempotency_key_reused;
  if (error.status === 0) return error.message;
  if (error.status === 400 && error.fieldErrors.length > 0) return "Check the entry and try again.";
  return GENERIC_ERROR_MESSAGE;
}
