import type { ENQUIRY_PRIORITIES, ENQUIRY_SORTS, TRIP_TYPES } from "@ghar/contracts";
import {
  ENQUIRY_LOST_REASONS,
  ENQUIRY_STATUSES,
  type EnquiryStage,
  type EnquiryStatus,
} from "@ghar/contracts";

/** Display copy for the CRM-4 enums. Keys come from the contract, so a new value fails to typecheck. */

export const STATUS_LABELS: Record<EnquiryStatus, string> = {
  NEW: "New",
  CONTACTED: "Contacted",
  QUALIFIED: "Qualified",
  QUOTATION_IN_PROGRESS: "Quotation in progress",
  QUOTATION_SENT: "Quotation sent",
  WON: "Won",
  LOST: "Lost",
};

/** Pipeline stage filter labels (CRM-6): lead = NEW or CONTACTED, closed = WON or LOST. */
export const STAGE_LABELS: Record<EnquiryStage, string> = {
  lead: "Lead",
  active: "Active",
  closed: "Closed",
};

export type LostReason = (typeof ENQUIRY_LOST_REASONS)[number];

export const LOST_REASON_LABELS: Record<LostReason, string> = {
  PRICE: "Price",
  PLANS_CHANGED: "Plans changed",
  BOOKED_ELSEWHERE: "Booked elsewhere",
  NO_RESPONSE: "No response",
  NOT_INTERESTED: "Not interested",
  OTHER: "Other",
};

export type EnquiryPriority = (typeof ENQUIRY_PRIORITIES)[number];

export const PRIORITY_LABELS: Record<EnquiryPriority, string> = {
  LOW: "Low",
  NORMAL: "Normal",
  HIGH: "High",
  URGENT: "Urgent",
};

export const TRIP_TYPE_LABELS: Record<(typeof TRIP_TYPES)[number], string> = {
  DOMESTIC: "Domestic",
  INTERNATIONAL: "International",
};

export const SORT_LABELS: Record<(typeof ENQUIRY_SORTS)[number], string> = {
  "-updatedAt": "Recently updated",
  updatedAt: "Least recently updated",
  "-createdAt": "Newest first",
  createdAt: "Oldest first",
  travelStart: "Travel date, earliest",
  "-travelStart": "Travel date, latest",
};

/** Tone for the status badge: open leads are informational, WON is success, LOST is a warning. */
export function statusTone(status: EnquiryStatus): "info" | "success" | "warning" | "neutral" {
  if (status === "WON") return "success";
  if (status === "LOST") return "warning";
  if (status === "NEW" || status === "CONTACTED") return "info";
  return "neutral";
}

export function isLostReason(code: string | null | undefined): code is LostReason {
  return (
    code !== null &&
    code !== undefined &&
    (ENQUIRY_LOST_REASONS as readonly string[]).includes(code)
  );
}

export function isEnquiryStatus(code: string): code is EnquiryStatus {
  return (ENQUIRY_STATUSES as readonly string[]).includes(code);
}

/** Field names of an enquiry as they read inside a timeline sentence ("Updated budget and dates"). */
export const ENQUIRY_FIELD_LABELS: Readonly<Record<string, string>> = {
  destinations: "destinations",
  tripType: "trip type",
  startingCity: "starting city",
  travelStart: "travel dates",
  travelEnd: "travel dates",
  flexibleDates: "flexible dates",
  nights: "nights",
  adults: "travellers",
  childAges: "travellers",
  infants: "travellers",
  requirements: "requirements",
  budgetPaise: "budget",
  source: "source",
  priority: "priority",
  remarks: "remarks",
};
