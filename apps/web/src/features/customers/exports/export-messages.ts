import { EXPORT_MAX_ROWS } from "@ghar/contracts";
import { ApiError } from "@/lib/api/errors";

export const EXPORT_TOO_LARGE_MESSAGE = `Too many rows — narrow the filters (max ${EXPORT_MAX_ROWS.toLocaleString("en-IN")}).`;
export const EXPORT_FORBIDDEN_MESSAGE = "You do not have permission to export these records.";
export const EXPORT_FAILED_MESSAGE = "The export failed. Try again.";

/**
 * Copy for a failed CSV export. The API's business-rule code (export_too_large) arrives in fieldErrors;
 * anything unrecognised gets the fixed copy, never server text.
 */
export function exportErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return EXPORT_FAILED_MESSAGE;
  if (error.status === 0) return error.message;
  if (error.status === 403) return EXPORT_FORBIDDEN_MESSAGE;
  const tooLarge = error.fieldErrors.some((fieldError) => fieldError.code === "export_too_large");
  if (error.status === 422 && tooLarge) return EXPORT_TOO_LARGE_MESSAGE;
  return EXPORT_FAILED_MESSAGE;
}
