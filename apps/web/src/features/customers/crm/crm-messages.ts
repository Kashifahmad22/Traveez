import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import { mutationErrorMessage } from "@/features/admin/api-messages";
import { ApiError } from "@/lib/api/errors";
import { CUSTOMER_ARCHIVED_MESSAGE, hasBusinessRuleCode } from "@/features/customers/messages";

/** 422 sub-code the API returns (as a field error with an empty path) when a customer is full. */
export const TRAVELLER_LIMIT_CODE = "traveller_limit_reached";
export const TRAVELLER_LIMIT_MESSAGE = "A customer can have at most 50 travellers.";
export const PREFERENCES_CONFLICT_MESSAGE =
  "These preferences were changed by someone else. Your changes were not saved. Reload the latest version and try again.";
export const RECORD_CONFLICT_MESSAGE =
  "This was changed by someone else while you were editing. Your changes were not saved. Reload the latest version and try again.";
export const NOTE_NOT_EDITABLE_MESSAGE =
  "Only the person who wrote this note can change it. It may no longer be available to you.";

export function isTravellerLimit(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 422 &&
    error.fieldErrors.some((f) => f.code === TRAVELLER_LIMIT_CODE)
  );
}

export function isVersionConflict(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409 && error.code === "VERSION_CONFLICT";
}

/**
 * Message for a failed CRM save. `unmatched` is the first server message that matched no form field; it is
 * used only after the known business codes, so our fixed copy always wins over server text.
 */
export function crmSaveMessage(
  error: unknown,
  conflictMessage = RECORD_CONFLICT_MESSAGE,
  unmatched?: string,
): string {
  if (!(error instanceof ApiError)) return GENERIC_ERROR_MESSAGE;
  if (isTravellerLimit(error)) return TRAVELLER_LIMIT_MESSAGE;
  if (hasBusinessRuleCode(error, "customer_archived")) return CUSTOMER_ARCHIVED_MESSAGE;
  if (isVersionConflict(error)) return conflictMessage;
  return unmatched ?? mutationErrorMessage(error);
}
