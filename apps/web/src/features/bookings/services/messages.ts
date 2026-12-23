import { BOOKING_SERVICE_BUSINESS_RULE_CODES } from "@ghar/contracts";
import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import { ApiError } from "@/lib/api/errors";
import { BOOKING_FORBIDDEN_MESSAGE, BOOKING_NOT_FOUND_MESSAGE } from "../messages";

type BookingServiceBusinessRuleCode = (typeof BOOKING_SERVICE_BUSINESS_RULE_CODES)[number];

export const SERVICE_CONFLICT_MESSAGE =
  "These services were changed by someone else while you were editing. Reload the latest version to continue.";

/** Every BOOKING_SERVICE_BUSINESS_RULE_CODES entry, in plain words (exhaustive by type). */
const RULE_MESSAGES: Record<BookingServiceBusinessRuleCode, string> = {
  booking_closed: "This booking is completed or cancelled, so its services can no longer change.",
  invalid_transition:
    "The service cannot move to that status from where it is now. Reload to see the moves that are allowed.",
  service_cancelled: "This service is cancelled, so it can no longer be edited.",
  supplier_not_available:
    "That supplier cannot be chosen for this service. It may be archived or outside your access. Pick another supplier.",
  supplier_category_mismatch:
    "That supplier does not serve this kind of service. Pick a supplier from the list for this service.",
};

/** Plain-words copy for a business rule code, or undefined for any other code. */
export function bookingServiceRuleCode(error: unknown): BookingServiceBusinessRuleCode | undefined {
  if (!(error instanceof ApiError)) return undefined;
  const found = error.fieldErrors.find((f) =>
    (BOOKING_SERVICE_BUSINESS_RULE_CODES as readonly string[]).includes(f.code),
  );
  return found ? (found.code as BookingServiceBusinessRuleCode) : undefined;
}

export function bookingServiceRuleMessage(code: BookingServiceBusinessRuleCode): string {
  return RULE_MESSAGES[code];
}

/** Plain-words message for a failed service write. Server text is never shown raw. */
export function bookingServiceMutationMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return GENERIC_ERROR_MESSAGE;
  if (error.status === 409) return SERVICE_CONFLICT_MESSAGE;
  if (error.status === 403) return BOOKING_FORBIDDEN_MESSAGE;
  if (error.status === 404) return BOOKING_NOT_FOUND_MESSAGE;
  const rule = bookingServiceRuleCode(error);
  if (rule) return RULE_MESSAGES[rule];
  if (error.status === 0) return error.message;
  if (error.status === 400 && error.fieldErrors.length > 0) return "Check the highlighted fields.";
  return GENERIC_ERROR_MESSAGE;
}

/** Shown in place of the list when the services cannot be read for a reason other than 403 or 404. */
export const SERVICES_UNAVAILABLE_MESSAGE =
  "The supplier confirmations could not be loaded. Try again.";
export const SERVICES_REFUSED_MESSAGE = "You do not have permission to see supplier confirmations.";
export const SUPPLIER_HINT_NO_ACCESS = "Ask a manager with supplier access to set the supplier.";
