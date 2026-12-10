import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import { ApiError } from "@/lib/api/errors";
import { SCHEDULE_BUSINESS_RULE_CODES, type ScheduleBusinessRuleCode } from "@ghar/contracts";
import { formatPaiseInr } from "@/features/quotations/money";

export const SCHEDULE_FORBIDDEN_MESSAGE = "You do not have permission to change this schedule.";
export const SCHEDULE_NOT_FOUND_MESSAGE = "Booking not found or not available to you.";
export const SCHEDULE_CONFLICT_MESSAGE =
  "This schedule was changed by someone else while you were editing. Reload the schedule to see the latest revision, then make your changes again.";

/** Plain words for every SCHEDULE_BUSINESS_RULE_CODES entry. Server text is never shown raw. */
export function scheduleRuleMessage(
  code: ScheduleBusinessRuleCode,
  bookingTotalPaise?: string,
): string {
  switch (code) {
    case "booking_cancelled":
      return "This booking is cancelled, so its schedule cannot be changed.";
    case "schedule_total_mismatch":
      return bookingTotalPaise !== undefined
        ? `The instalments must add up to the booking total of ${formatPaiseInr(bookingTotalPaise)}. Check the amounts.`
        : "The instalments must add up to the booking total. Check the amounts.";
    case "schedule_unchanged":
      return "Nothing has changed from the current schedule. Change an instalment, or close this dialog.";
  }
}

export function scheduleRuleCode(error: unknown): ScheduleBusinessRuleCode | undefined {
  if (!(error instanceof ApiError)) return undefined;
  const found = error.fieldErrors.find(
    (f) => f.path === "" && (SCHEDULE_BUSINESS_RULE_CODES as readonly string[]).includes(f.code),
  );
  return found ? (found.code as ScheduleBusinessRuleCode) : undefined;
}

/** Plain-words message for a failed schedule write (the 409 case is handled with a reload action by the caller). */
export function scheduleMutationMessage(error: unknown, bookingTotalPaise?: string): string {
  if (!(error instanceof ApiError)) return GENERIC_ERROR_MESSAGE;
  if (error.status === 403) return SCHEDULE_FORBIDDEN_MESSAGE;
  if (error.status === 404) return SCHEDULE_NOT_FOUND_MESSAGE;
  if (error.status === 409 || error.code === "VERSION_CONFLICT") return SCHEDULE_CONFLICT_MESSAGE;
  const rule = scheduleRuleCode(error);
  if (rule) return scheduleRuleMessage(rule, bookingTotalPaise);
  if (error.status === 0) return error.message;
  if (error.status === 400 && error.fieldErrors.length > 0) {
    return "Check the instalments and try again.";
  }
  return GENERIC_ERROR_MESSAGE;
}
