import {
  DESTINATIONS_BUSINESS_RULE_CODES,
  type DestinationsBusinessRuleCode,
} from "@ghar/contracts";
import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import { mutationErrorMessage } from "@/features/admin/api-messages";
import { ApiError } from "@/lib/api/errors";

export const DESTINATION_RELOAD_MESSAGE =
  "This place was changed by someone else while you were editing. Reload the list to see the latest version, then try again.";

/** Copy for each SUP-4 business-rule code (422). Typed so that a new contract code must be added here. */
export const DESTINATION_RULE_MESSAGES: Record<DestinationsBusinessRuleCode, string> = {
  duplicate_name:
    "A place with this name already exists here. Names must be unique among the active places under the same parent. Use another name.",
  parent_not_available:
    "That parent place is not available. Choose an active place in the same country, or search again.",
  parent_rank:
    "A place must sit under a place of a higher level: country, then state, then city, then area.",
  has_active_children:
    "This place still has active places under it. Archive or move those places first.",
  parent_archived:
    "The parent place is archived, so this place cannot be restored yet. Restore the parent first.",
  already_archived: "This place is already archived. Reload the list to see its current state.",
  not_archived: "This place is not archived. Reload the list to see its current state.",
  record_archived:
    "This place is archived, so it cannot be changed. Restore it first to make changes.",
};

const RULE_CODES: readonly string[] = DESTINATIONS_BUSINESS_RULE_CODES;

/** The first known SUP-4 business-rule code in a failed response (top-level code or a field error). */
export function destinationRuleCode(error: unknown): DestinationsBusinessRuleCode | undefined {
  if (!(error instanceof ApiError)) return undefined;
  const codes = [error.code, ...error.fieldErrors.map((f) => f.code)];
  const known = codes.find((code) => RULE_CODES.includes(code));
  return known as DestinationsBusinessRuleCode | undefined;
}

/**
 * Message for a failed destination write. A 409 is a stale record and gets the reload prompt. Known rule codes
 * (422) get their copy; anything else uses the shared validation or generic copy.
 */
export function destinationMutationMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 409) return DESTINATION_RELOAD_MESSAGE;
  const code = destinationRuleCode(error);
  if (code !== undefined) return DESTINATION_RULE_MESSAGES[code];
  if (!(error instanceof ApiError)) return GENERIC_ERROR_MESSAGE;
  return mutationErrorMessage(error);
}
