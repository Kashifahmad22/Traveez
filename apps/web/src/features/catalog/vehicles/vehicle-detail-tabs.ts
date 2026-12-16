import { hasSensitive, type CurrentUser } from "@ghar/contracts";

/**
 * Tabs on the vehicle detail page (SUP-3). Rates exist only for holders of `sensitive.transport_costs`: the tab
 * is not rendered and its queries never run. Cosmetic only; the API refuses the rate routes (403).
 */
export const VEHICLE_TABS = ["details", "availability", "rates"] as const;
export type VehicleTab = (typeof VEHICLE_TABS)[number];

export const VEHICLE_TAB_LABELS: Record<VehicleTab, string> = {
  details: "Details",
  availability: "Availability",
  rates: "Rates",
};

export function canSeeVehicleRates(user: CurrentUser): boolean {
  return hasSensitive(user, "sensitive.transport_costs");
}

/** The tabs this user may open, in display order. */
export function visibleVehicleTabs(user: CurrentUser): VehicleTab[] {
  return canSeeVehicleRates(user)
    ? [...VEHICLE_TABS]
    : VEHICLE_TABS.filter((tab) => tab !== "rates");
}

/** The tab named in the URL when this user may see it, otherwise Details. */
export function resolveVehicleTab(
  value: string | null,
  visible: readonly VehicleTab[],
): VehicleTab {
  const found = visible.find((tab) => tab === value);
  return found ?? "details";
}
