import type { QUOTATION_SHARE_STATUSES, QUOTATION_STATES } from "@ghar/contracts";

type QuotationState = (typeof QUOTATION_STATES)[number];
type QuotationShareStatus = (typeof QUOTATION_SHARE_STATUSES)[number];

export const QUOTATION_STATE_LABELS: Record<QuotationState, string> = {
  DRAFT: "Draft",
  PENDING_APPROVAL: "Pending approval",
  APPROVED: "Approved",
  REJECTED: "Rejected",
};

export const APPROVAL_REASON_LABELS: Record<string, string> = {
  DISCOUNT_ABOVE_LIMIT: "Discount above your limit",
  BELOW_MARGIN_FLOOR: "Margin below the organisation floor",
};

export const SUPPLY_MODEL_LABELS: Record<string, string> = {
  TOUR_PACKAGE_NO_ITC: "Tour package (no input credit)",
  TOUR_PACKAGE_WITH_ITC: "Tour package (with input credit)",
  PURE_AGENT: "Pure agent",
  AIR_TICKETING: "Air ticketing",
  STANDALONE_SERVICES: "Standalone services",
};

export const LINE_CATEGORY_LABELS: Record<string, string> = {
  HOTEL: "Hotel",
  TRANSPORT: "Transport",
  ACTIVITY: "Activity",
  FLIGHT: "Flight",
  SERVICE_FEE: "Service fee",
  OTHER: "Other",
};

/** Share status copy. Neither label says "delivered" or "read": the app has no delivery receipts (D-077). */
export const SHARE_STATUS_LINK_GENERATED = "WhatsApp opened with message — not confirmed";

export function shareStatusText(
  status: QuotationShareStatus,
  markedBy: string | undefined,
  markedOnText: string | undefined,
): string {
  if (status === "LINK_GENERATED") return SHARE_STATUS_LINK_GENERATED;
  return `Marked as sent by ${markedBy ?? "a team member"} on ${markedOnText ?? "an unknown date"} (not a delivery receipt)`;
}

export const PRICING_WARNING_LABELS: Record<string, string> = {
  ESTIMATE_RULES_NOT_APPROVED:
    "Tax rules used here are not yet approved by the CA: figures are estimates.",
  SELLING_BELOW_COST: "A selling price is below its landed cost.",
  TARGET_NOT_EXACT: "The target price could not be matched exactly.",
  PLACE_OF_SUPPLY_DEFAULTED_TO_AGENCY_STATE: "Place of supply defaulted to the agency state.",
  ITC_UNCONFIRMED: "Input tax credit is unconfirmed.",
};

export const ESTIMATE_NOTICE =
  "Estimate: tax and totals are provisional until the tax rules are approved by the CA.";
