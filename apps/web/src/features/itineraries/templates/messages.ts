import { CATALOG_ITEM_NOT_AVAILABLE } from "@ghar/contracts";
import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import { mutationErrorMessage } from "@/features/admin/api-messages";
import { ApiError } from "@/lib/api/errors";
import { ITINERARY_UNAVAILABLE_ITEM_MESSAGE, itineraryMutationMessage } from "../messages";

export const TEMPLATE_VERSION_CONFLICT_MESSAGE =
  "This template was changed by someone else while you were editing. Your changes were not saved.";
export const TEMPLATE_FORBIDDEN_MESSAGE = "Only its creator or a manager can change this template.";
export const TEMPLATE_UNAVAILABLE_ITEM_MESSAGE = ITINERARY_UNAVAILABLE_ITEM_MESSAGE;

/** One friendly line per ITINERARY_TEMPLATES_BUSINESS_RULE_CODES entry. Server text is never shown. */
const RULE_MESSAGES: Readonly<Record<string, string>> = {
  duplicate_name: "A template with this name already exists. Choose another name.",
  record_archived: "This template is archived. Restore it before making changes.",
  already_archived: "This template is already archived.",
  not_archived: "This template is not archived.",
  contains_unavailable_items:
    "This plan uses a hotel or vehicle that is no longer available. Remove it or pick another.",
  template_not_available: "This template is no longer available. Choose another template.",
};

/** The first business-rule code on a failed response (rule codes ride in fieldErrors). */
export function templateRuleCode(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  return error.fieldErrors.find((f) => RULE_MESSAGES[f.code] !== undefined)?.code;
}

/** Message for a failed template write (edit details, days, archive, restore, save as template). */
export function templateMutationMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return GENERIC_ERROR_MESSAGE;
  if (error.status === 409) return TEMPLATE_VERSION_CONFLICT_MESSAGE;
  if (error.status === 403) return TEMPLATE_FORBIDDEN_MESSAGE;
  const rule = templateRuleCode(error);
  if (rule) return RULE_MESSAGES[rule] ?? GENERIC_ERROR_MESSAGE;
  if (error.fieldErrors.some((f) => f.code === CATALOG_ITEM_NOT_AVAILABLE)) {
    return TEMPLATE_UNAVAILABLE_ITEM_MESSAGE;
  }
  return mutationErrorMessage(error);
}

/**
 * Message for a failed create-from-template (POST /itineraries with templateId). The two 422 codes have their own
 * copy here; everything else falls back to the itinerary copy.
 */
export function createFromTemplateMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 422) {
    if (templateRuleCode(error) === "template_not_available") {
      return RULE_MESSAGES.template_not_available ?? GENERIC_ERROR_MESSAGE;
    }
    if (templateRuleCode(error) === "contains_unavailable_items") {
      return "This template uses a hotel or vehicle that is no longer available, so this option cannot start from it. Choose another template or ask a manager to update it.";
    }
  }
  return itineraryMutationMessage(error);
}
