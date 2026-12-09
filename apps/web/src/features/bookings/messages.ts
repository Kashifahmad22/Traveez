import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import { ApiError } from "@/lib/api/errors";
import { BOOKING_BUSINESS_RULE_CODES } from "@ghar/contracts";

type BookingBusinessRuleCode = (typeof BOOKING_BUSINESS_RULE_CODES)[number];

export const BOOKING_CONFLICT_MESSAGE =
  "This booking was changed by someone else while you were editing. Reload the latest version to continue.";
export const BOOKING_FORBIDDEN_MESSAGE = "You do not have permission to make this change.";
export const BOOKING_NOT_FOUND_MESSAGE = "Booking not found or not available to you.";

/** Every BOOKING_BUSINESS_RULE_CODES entry, in plain words (exhaustive by type). */
const RULE_MESSAGES: Record<BookingBusinessRuleCode, string> = {
  enquiry_archived: "The enquiry is archived, so this quotation cannot be turned into a booking.",
  version_not_approved:
    "Only an approved version can be accepted. Approve this version before recording the acceptance.",
  not_latest_approved:
    "A newer approved version exists. Open the quotation and accept the latest approved version.",
  quotation_expired:
    "This version has passed its validity date, so it cannot be accepted. Revise the quotation first.",
  acceptance_in_future: "The acceptance time cannot be in the future. Check the date and time.",
  acceptance_before_approval:
    "The acceptance time is before this version was approved. Check the date and time.",
  already_converted: "This version has already been turned into a booking.",
  quotation_has_booking:
    "This quotation already has an active booking, so it cannot be converted again.",
  invalid_transition: "The booking cannot move to that status from its current status.",
  booking_closed: "This booking is completed or cancelled, so it can no longer change.",
};

export function bookingRuleCode(error: unknown): BookingBusinessRuleCode | undefined {
  if (!(error instanceof ApiError)) return undefined;
  const found = error.fieldErrors.find(
    (f) => f.path === "" && (BOOKING_BUSINESS_RULE_CODES as readonly string[]).includes(f.code),
  );
  return found ? (found.code as BookingBusinessRuleCode) : undefined;
}

/** Plain-words message for a failed booking write. 409 gets its own copy; server text is never shown raw. */
export function bookingMutationMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return GENERIC_ERROR_MESSAGE;
  if (error.status === 409) return BOOKING_CONFLICT_MESSAGE;
  if (error.status === 403) return BOOKING_FORBIDDEN_MESSAGE;
  if (error.status === 404) return BOOKING_NOT_FOUND_MESSAGE;
  const rule = bookingRuleCode(error);
  if (rule) return RULE_MESSAGES[rule];
  if (error.status === 0) return error.message;
  if (error.status === 400 && error.fieldErrors.length > 0) return "Check the highlighted fields.";
  return GENERIC_ERROR_MESSAGE;
}

/** Message for a failed read (list or booking page). */
export function bookingLoadMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 404) return BOOKING_NOT_FOUND_MESSAGE;
  return GENERIC_ERROR_MESSAGE;
}
