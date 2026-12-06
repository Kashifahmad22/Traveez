import { ApiError } from "@/lib/api/errors";
import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import type { FieldError } from "@ghar/contracts";

export const FORBIDDEN_CHANGE_MESSAGE = "You do not have permission to make this change.";

/**
 * Message for a failed mutation. The API's own problem title is used only for validation and
 * business-rule failures; anything else gets fixed copy, so server text is never rendered blindly.
 */
export function mutationErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return GENERIC_ERROR_MESSAGE;
  if (error.status === 403) return FORBIDDEN_CHANGE_MESSAGE;
  if (error.status === 409) return "This changed while you were editing. Reload and try again.";
  if (error.status === 404) return "Not found or no access.";
  if (error.code === "VALIDATION_FAILED" || error.code === "BUSINESS_RULE_VIOLATION") {
    return error.message;
  }
  if (error.status === 0) return error.message;
  return GENERIC_ERROR_MESSAGE;
}

/** Field-level errors from a 400 response, for forms that can show them next to the field. */
export function fieldErrorsOf(error: unknown): readonly FieldError[] {
  return error instanceof ApiError ? error.fieldErrors : [];
}
