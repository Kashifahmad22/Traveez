import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import { mutationErrorMessage } from "@/features/admin/api-messages";
import { ApiError } from "@/lib/api/errors";

/** Shown wherever a customer-archived 422 can come back (customer, CRM-3 and CRM-4 writes). */
export const CUSTOMER_ARCHIVED_MESSAGE =
  "This customer is archived. Restore the customer before making changes.";

export const VERSION_CONFLICT_MESSAGE =
  "This customer was changed by someone else while you were editing. Your changes were not saved.";

/** 422 BUSINESS_RULE_VIOLATION sub-codes arrive as fieldErrors with an empty path (API_CONTRACTS). */
const BUSINESS_MESSAGES: Readonly<Record<string, string>> = {
  already_archived: "This customer is already archived.",
  not_archived: "This customer is not archived.",
  customer_archived: CUSTOMER_ARCHIVED_MESSAGE,
  not_pending: "This request has already been decided or cancelled.",
  requester_scope_insufficient:
    "The requester's customer view access does not allow this. Give them customer view access at assigned scope or wider, then try again.",
};

/** "Too many lookups, try again in N minutes" (spec copy), rounded up, at least one minute. */
export function rateLimitMessage(error: ApiError): string {
  if (error.retryAfterSeconds === undefined) return "Too many lookups. Try again later.";
  const minutes = Math.max(1, Math.ceil(error.retryAfterSeconds / 60));
  return `Too many lookups, try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
}

/** True when the API answered with this 422 sub-code (fieldErrors with an empty path). */
export function hasBusinessRuleCode(error: unknown, code: string): boolean {
  return (
    error instanceof ApiError &&
    error.status === 422 &&
    error.fieldErrors.some((f) => f.code === code)
  );
}

/** The 422 sub-code this error carries, if it is one the customer screens explain. */
export function businessRuleCode(error: unknown): string | undefined {
  if (!(error instanceof ApiError) || error.status !== 422) return undefined;
  return error.fieldErrors.find((f) => f.code in BUSINESS_MESSAGES)?.code;
}

/** Message for a failed customer mutation (action dialogs, access requests, lookup-side writes). */
export function customerMutationMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return GENERIC_ERROR_MESSAGE;
  if (error.status === 429) return rateLimitMessage(error);
  if (error.status === 409 && error.code === "VERSION_CONFLICT") return VERSION_CONFLICT_MESSAGE;
  const code = businessRuleCode(error);
  if (code) return BUSINESS_MESSAGES[code] ?? mutationErrorMessage(error);
  return mutationErrorMessage(error);
}

/** Copy for a failed read of the lookup: rate limits are explained, anything else is non-blocking. */
export function lookupFailureMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 429) return rateLimitMessage(error);
  return "We could not check for an existing customer. The system checks again when you save.";
}
