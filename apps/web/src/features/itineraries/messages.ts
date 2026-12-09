import { CATALOG_ITEM_NOT_AVAILABLE } from "@ghar/contracts";
import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import { mutationErrorMessage } from "@/features/admin/api-messages";
import { ApiError } from "@/lib/api/errors";

export const ITINERARY_VERSION_CONFLICT_MESSAGE =
  "This option was changed by someone else while you were editing.";
export const ITINERARY_ARCHIVED_MESSAGE =
  "This option is archived. Restore it before making changes.";
export const ITINERARY_ENQUIRY_ARCHIVED_MESSAGE =
  "The enquiry for this option is archived, so its itineraries cannot be changed.";
export const ITINERARY_UNAVAILABLE_ITEM_MESSAGE =
  "This hotel or vehicle is no longer available. Remove it or pick another.";
export const ITINERARY_LOAD_FAILED_MESSAGE = "The itinerary could not be loaded.";

const RULE_MESSAGES: Readonly<Record<string, string>> = {
  record_archived: ITINERARY_ARCHIVED_MESSAGE,
  enquiry_archived: ITINERARY_ENQUIRY_ARCHIVED_MESSAGE,
  already_archived: "This option is already archived.",
  not_archived: "This option is not archived.",
  contains_unavailable_items:
    "This option uses a hotel or vehicle that is no longer available, so it cannot be duplicated.",
};

/** The first business-rule code on a failed response (422 sub-codes ride in fieldErrors). */
export function itineraryRuleCode(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  return error.fieldErrors.find((f) => RULE_MESSAGES[f.code] !== undefined)?.code;
}

/** Message for a failed itinerary write. Server text is shown only for validation failures. */
export function itineraryMutationMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return GENERIC_ERROR_MESSAGE;
  if (error.status === 409) return ITINERARY_VERSION_CONFLICT_MESSAGE;
  const rule = itineraryRuleCode(error);
  if (rule) return RULE_MESSAGES[rule] ?? GENERIC_ERROR_MESSAGE;
  if (error.fieldErrors.some((f) => f.code === CATALOG_ITEM_NOT_AVAILABLE)) {
    return ITINERARY_UNAVAILABLE_ITEM_MESSAGE;
  }
  return mutationErrorMessage(error);
}
