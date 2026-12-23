import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import { ApiError } from "@/lib/api/errors";
import { formatPaiseInr } from "../money";

export const CONFLICT_MESSAGE =
  "Someone else changed the charge. The latest figures are shown; check them and try again.";

const SAVE_RULE_MESSAGES: Record<string, string> = {
  charge_exceeds_total: "The charge cannot be more than the booking total.",
  booking_not_cancelled: "Only a cancelled booking can have a cancellation charge.",
};

/** True when the server refused with this business rule code (path "", the whole request). */
export function hasRuleCode(error: unknown, code: string): boolean {
  if (!(error instanceof ApiError)) return false;
  return error.fieldErrors.some((f) => f.path === "" && f.code === code);
}

/** Copy for a failed cancellation-charge save. Server text is never shown raw. */
export function cancellationSaveMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 409) return CONFLICT_MESSAGE;
  for (const [code, message] of Object.entries(SAVE_RULE_MESSAGES)) {
    if (hasRuleCode(error, code)) return message;
  }
  return GENERIC_ERROR_MESSAGE;
}

/** Copy for a refund refused because it would take net received below the charge (422 exceeds_refund_due). */
export function refundExceedsDueMessage(refundDuePaise: string): string {
  return `This refund would go below the cancellation charge. The most you can refund is ${formatPaiseInr(refundDuePaise)}.`;
}
