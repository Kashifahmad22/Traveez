import { TASK_BUSINESS_RULE_CODES, type TaskBusinessRuleCode } from "@ghar/contracts";
import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import { mutationErrorMessage } from "@/features/admin/api-messages";
import { ApiError } from "@/lib/api/errors";

export const TASK_CHANGED_MESSAGE =
  "This task was changed by someone else while you were editing. Your change was not saved. Reload the latest version and try again.";
export const TASK_CUSTOMER_NO_ACCESS = "Customer (no access)";

/** Fixed copy for each 422 sub-code of the task contract. Server text is never shown for these. */
export const TASK_BUSINESS_MESSAGES: Readonly<Record<TaskBusinessRuleCode, string>> = {
  task_closed: "This task is already done or cancelled, so it can no longer be changed.",
  outcome_required: "Describe the outcome of this follow-up before you mark it done.",
  assignee_cannot_see_record:
    "This employee cannot see the linked customer or enquiry, so they cannot take this task. Choose someone else.",
  assignee_unchanged: "This task already belongs to that employee. Choose someone else.",
  task_system_managed: "Payment reminders are managed automatically and can't be edited.",
};

/** The task business-rule sub-code this error carries (422 fieldErrors with an empty path), if any. */
export function taskBusinessCode(error: unknown): TaskBusinessRuleCode | undefined {
  if (!(error instanceof ApiError) || error.status !== 422) return undefined;
  const found = error.fieldErrors.find((f) =>
    (TASK_BUSINESS_RULE_CODES as readonly string[]).includes(f.code),
  );
  return found ? (found.code as TaskBusinessRuleCode) : undefined;
}

/** True for a stale write: the task changed since the dialog loaded it (409 VERSION_CONFLICT). */
export function isTaskConflict(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409;
}

/** Message for a failed task mutation. 409 asks for a reload; 422 codes get fixed copy. */
export function taskMutationMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return GENERIC_ERROR_MESSAGE;
  if (isTaskConflict(error)) return TASK_CHANGED_MESSAGE;
  const code = taskBusinessCode(error);
  if (code) return TASK_BUSINESS_MESSAGES[code];
  return mutationErrorMessage(error);
}

/**
 * Message for a form-level failure. A 400 validation failure shows the first server message that matched no
 * field; everything else uses the fixed copy above, so server text is never shown for business rules.
 */
export function taskFormMessage(error: unknown, unmatched: readonly string[] = []): string {
  if (error instanceof ApiError && error.code === "VALIDATION_FAILED" && unmatched[0]) {
    return unmatched[0];
  }
  return taskMutationMessage(error);
}
