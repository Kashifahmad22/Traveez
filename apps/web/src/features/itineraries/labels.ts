import { optionLetter, type ItineraryItem, type ItinerarySummary } from "@ghar/contracts";

/** "Option A – Goa weekend". The letter comes from the contract helper so every screen agrees. */
export function optionHeading(option: Pick<ItinerarySummary, "optionNo" | "title">): string {
  return `Option ${optionLetter(option.optionNo)} – ${option.title}`;
}

export function optionShortLabel(optionNo: number): string {
  return `Option ${optionLetter(optionNo)}`;
}

export const ITEM_KIND_LABELS: Record<ItineraryItem["kind"], string> = {
  HOTEL_STAY: "Hotel stay",
  VEHICLE: "Vehicle",
  ACTIVITY: "Activity",
  NOTE: "Note",
};

export const NO_LONGER_AVAILABLE = "No longer available";
