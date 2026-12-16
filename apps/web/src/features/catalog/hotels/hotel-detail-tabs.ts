import { hasSensitive, type CurrentUser } from "@ghar/contracts";

/**
 * Tabs on the hotel detail page. Contracts and Rates exist only for holders of `sensitive.hotel_rates`:
 * the tab is not rendered and its queries never run. Cosmetic only; the API refuses the routes (403).
 */
export const HOTEL_TABS = ["details", "rooms", "availability", "contracts", "rates"] as const;
export type HotelTab = (typeof HOTEL_TABS)[number];

export const HOTEL_TAB_LABELS: Record<HotelTab, string> = {
  details: "Details",
  rooms: "Rooms",
  availability: "Availability",
  contracts: "Contracts",
  rates: "Rates",
};

export function canSeeHotelRates(user: CurrentUser): boolean {
  return hasSensitive(user, "sensitive.hotel_rates");
}

/** The tabs this user may open, in display order. */
export function visibleHotelTabs(user: CurrentUser): HotelTab[] {
  return canSeeHotelRates(user)
    ? [...HOTEL_TABS]
    : HOTEL_TABS.filter((tab) => tab !== "contracts" && tab !== "rates");
}

/** The tab named in the URL when this user may see it, otherwise Details. */
export function resolveHotelTab(value: string | null, visible: readonly HotelTab[]): HotelTab {
  const found = visible.find((tab) => tab === value);
  return found ?? "details";
}
