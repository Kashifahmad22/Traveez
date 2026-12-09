import type { HOTEL_CATEGORIES, MEAL_PLANS, VEHICLE_TYPES } from "@ghar/contracts";

export type HotelCategoryValue = (typeof HOTEL_CATEGORIES)[number];
export type MealPlanValue = (typeof MEAL_PLANS)[number];
export type VehicleTypeValue = (typeof VEHICLE_TYPES)[number];

export const HOTEL_CATEGORY_LABELS: Record<HotelCategoryValue, string> = {
  BUDGET: "Budget",
  THREE_STAR: "3 star",
  FOUR_STAR: "4 star",
  FIVE_STAR: "5 star",
  LUXURY: "Luxury",
  HOMESTAY: "Homestay",
};

export const MEAL_PLAN_LABELS: Record<MealPlanValue, string> = {
  EP: "Room only (EP)",
  CP: "Breakfast (CP)",
  MAP: "Breakfast and dinner (MAP)",
  AP: "All meals (AP)",
};

export const VEHICLE_TYPE_LABELS: Record<VehicleTypeValue, string> = {
  SEDAN: "Sedan",
  SUV: "SUV",
  MUV: "MUV",
  TEMPO_TRAVELLER: "Tempo traveller",
  MINI_BUS: "Mini bus",
  BUS: "Bus",
  OTHER: "Other",
};

export const CATALOG_SORT_LABELS: Record<"name" | "-updatedAt", string> = {
  name: "Name (A–Z)",
  "-updatedAt": "Recently updated",
};

/** "Yes" / "No" for a boolean fact on a record. */
export function yesNo(value: boolean): string {
  return value ? "Yes" : "No";
}
