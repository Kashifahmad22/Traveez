import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import { ApiError } from "@/lib/api/errors";

export const QUOTATION_CONFLICT_MESSAGE =
  "This quotation was changed by someone else while you were editing. Your edits are still shown; reload the latest version to continue.";
export const QUOTATION_FORBIDDEN_MESSAGE = "You do not have permission to make this change.";

/** 422 business-rule codes (fieldErrors[].code with an empty path), in plain words. */
const RULE_MESSAGES: Readonly<Record<string, string>> = {
  enquiry_archived: "The enquiry is archived, so its quotations cannot be changed.",
  itinerary_archived: "This itinerary option is archived. Restore it before quoting it.",
  quotation_exists: "This option already has a quotation.",
  version_locked:
    "This version is final and cannot be changed. Revise the quotation to make changes.",
  pricing_incomplete: "Price every line before you finalise.",
  draft_exists: "A draft already exists. Edit the draft instead of revising.",
  not_pending_approval: "This quotation is no longer waiting for approval.",
  version_not_approved: "Only approved versions can be shared or made into a PDF.",
  not_latest_approved:
    "Only the latest approved version can be shared. Revise the quotation to share a newer one.",
  quotation_expired:
    "This version has passed its validity date. Revise the quotation to share it again.",
  pdf_required: "Generate the PDF before sharing.",
  phone_not_on_customer: "That number is not on the customer's record.",
  no_customer_phone: "The customer has no phone number to share with.",
  share_already_marked: "This share is already marked as sent.",
  self_approval_forbidden:
    "You finalised this version, so a colleague with approval rights must approve it.",
};

/** Shown to the employee who finalised a pending version (no approve action for them). */
export const SELF_APPROVAL_NOTE = "You finalised this version, so a colleague must approve it.";

/** 400 pricing-engine field errors (PRICING_ERROR_CODES), in plain words. */
const PRICING_MESSAGES: Readonly<Record<string, string>> = {
  amount_out_of_range: "This amount is out of range.",
  fx_rate_missing: "No exchange rate is set for this currency yet.",
  fx_rate_unused: "This currency is not used by any line.",
  tax_rule_missing: "No tax rule applies to this line.",
  tax_rule_ambiguous: "More than one tax rule applies. Enter the supplier tax rule code.",
  tax_rule_wrong_side: "This tax rule is not a supplier-side rule.",
  discount_exceeds_price: "The discount is larger than the price.",
  place_of_supply_unknown: "The place of supply is unknown for this line.",
  gst_registration_missing: "No GST registration covers the quote date.",
  slab_needs_unit_days: "This tax rule needs the number of days for the line.",
  supply_model_missing: "Choose a supply model.",
  target_needs_cost: "A target price needs costs first.",
  target_not_supported: "A target price is not supported for this quotation.",
  invalid_rate: "This rate is not valid.",
};

export function quotationRuleCode(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  return error.fieldErrors.find((f) => f.path === "" && RULE_MESSAGES[f.code] !== undefined)?.code;
}

/** Plain-words message for a failed quotation write. 409 gets its own copy; server text is never shown raw. */
export function quotationMutationMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return GENERIC_ERROR_MESSAGE;
  if (error.status === 409) return QUOTATION_CONFLICT_MESSAGE;
  if (error.status === 403) return QUOTATION_FORBIDDEN_MESSAGE;
  if (error.status === 404) return "Quotation not found or not available to you.";
  const rule = quotationRuleCode(error);
  if (rule) return RULE_MESSAGES[rule] ?? GENERIC_ERROR_MESSAGE;
  if (error.status === 0) return error.message;
  if (error.status === 400 && error.fieldErrors.length > 0) return "Check the highlighted fields.";
  return GENERIC_ERROR_MESSAGE;
}

/** Field-level text for one pricing error code. */
export function pricingFieldMessage(code: string): string {
  return PRICING_MESSAGES[code] ?? "Check this value.";
}

/**
 * Maps a pricing error path ("lines.2.unitCost.currency", "lines.0.markup", "supplyModel") to where it shows:
 * the line index and the line field, or the quote level when there is no line index.
 */
export function pricingErrorTarget(path: string): {
  line: number | undefined;
  field:
    "unitCost" | "markup" | "quantity" | "description" | "supplierTaxRuleCode" | "line" | "quote";
} {
  const match = /^lines\.(\d+)(?:\.([A-Za-z]+))?/.exec(path);
  if (!match) return { line: undefined, field: "quote" };
  const line = Number(match[1]);
  const name = match[2];
  const known = ["unitCost", "markup", "quantity", "description", "supplierTaxRuleCode"] as const;
  const field = (known as readonly string[]).includes(name ?? "")
    ? (name as (typeof known)[number])
    : "line";
  return { line, field };
}

/** Message for a failed read (detail or version). */
export function quotationLoadMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 404)
    return "Quotation not found or not available to you.";
  return GENERIC_ERROR_MESSAGE;
}
