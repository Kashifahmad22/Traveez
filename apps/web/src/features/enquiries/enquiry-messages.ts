import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import { mutationErrorMessage } from "@/features/admin/api-messages";
import { CUSTOMER_ARCHIVED_MESSAGE, hasBusinessRuleCode } from "@/features/customers/messages";
import { ApiError } from "@/lib/api/errors";

export const ENQUIRY_ARCHIVED_MESSAGE =
  "This enquiry is archived. Restore it before making changes.";
export const INVALID_TRANSITION_MESSAGE =
  "That status change is not allowed from the current status. Reload to see the latest status.";
export const ENQUIRY_VERSION_CONFLICT_MESSAGE =
  "This enquiry was changed by someone else. Reload the latest version and try again.";
export const ENQUIRY_LOAD_FAILED_MESSAGE = "The enquiry could not be loaded.";

/**
 * Message for a failed enquiry write (forms, status, owner, archive). The 422 sub-codes of CRM-4 and
 * CRM-3 ride in fieldErrors with an empty path; `customer_archived` is shared with the customer screens.
 * Server text is never shown blindly: anything unknown falls back to the shared mapper.
 */
export function enquiryMutationMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return GENERIC_ERROR_MESSAGE;
  if (error.status === 409 && error.code === "VERSION_CONFLICT") {
    return ENQUIRY_VERSION_CONFLICT_MESSAGE;
  }
  if (hasBusinessRuleCode(error, "customer_archived")) return CUSTOMER_ARCHIVED_MESSAGE;
  if (hasBusinessRuleCode(error, "enquiry_archived")) return ENQUIRY_ARCHIVED_MESSAGE;
  if (hasBusinessRuleCode(error, "invalid_transition")) return INVALID_TRANSITION_MESSAGE;
  if (hasBusinessRuleCode(error, "already_archived")) return "This enquiry is already archived.";
  if (hasBusinessRuleCode(error, "not_archived")) return "This enquiry is not archived.";
  return mutationErrorMessage(error);
}

/** Field-level message from a failed write, if the server pinned it to a field. */
export function fieldIssueMessage(error: unknown, field: string): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  return error.fieldErrors.find((f) => f.path === field)?.message;
}
