import { isApiError } from "@/lib/api/errors";

export const EXPORT_TOO_LARGE_COPY = "Too many rows for one file. Choose a shorter date range.";
export const EXPORT_FORBIDDEN_COPY = "You don't have access to this register.";
export const EXPORT_FAILED_COPY = "The export failed. Try again.";

/**
 * Copy for a failed register download. The API's business-rule code (export_too_large) arrives in
 * fieldErrors; server text is never shown.
 */
export function financeExportErrorMessage(error: unknown): string {
  if (!isApiError(error)) return EXPORT_FAILED_COPY;
  if (error.fieldErrors.some((fieldError) => fieldError.code === "export_too_large")) {
    return EXPORT_TOO_LARGE_COPY;
  }
  if (error.status === 403) return EXPORT_FORBIDDEN_COPY;
  return EXPORT_FAILED_COPY;
}
