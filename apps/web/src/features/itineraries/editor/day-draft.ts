import type { ItineraryTemplateDetail } from "@ghar/contracts";
import type { MealPlanValue } from "@/features/catalog/labels";
import type { ReplaceDaysInput } from "../api/itineraries-api";
import { parseWhole } from "../form-parse";

/**
 * The day plan as the editor holds it while the user works. Every item keeps only what the day plan request
 * needs, plus display text taken from the server's cost-free view (hotel name, city, vehicle name). Keys are
 * client-only and never sent. Numbers stay as text until the request is built.
 */
export type ItemDraft =
  | {
      key: string;
      kind: "HOTEL_STAY";
      hotelId: string;
      label: string;
      available: boolean;
      nights: string;
      rooms: string;
      mealPlan: "" | MealPlanValue;
      roomDescription: string;
    }
  | {
      key: string;
      kind: "VEHICLE";
      vehicleId: string;
      label: string;
      available: boolean;
      description: string;
    }
  | { key: string; kind: "ACTIVITY"; title: string; description: string }
  | { key: string; kind: "NOTE"; description: string };

export interface DayDraft {
  key: string;
  title: string;
  description: string;
  overnightCity: string;
  items: ItemDraft[];
}

let sequence = 0;
function nextKey(prefix: string): string {
  sequence += 1;
  return `${prefix}-${sequence}`;
}

/**
 * One item of a saved plan as the editor reads it: an itinerary item (with its row id) or a template item (without
 * one). Only the fields the draft keeps are read, so both shapes work.
 */
export type PlanItemSource = ItineraryTemplateDetail["days"][number]["items"][number];

/** One saved day of a plan: an itinerary day (with ids) or a template day. */
export interface PlanDaySource {
  title: string;
  description: string | null;
  overnightCity: string | null;
  items: readonly PlanItemSource[];
}

export function draftFromDays(days: readonly PlanDaySource[]): DayDraft[] {
  return days.map((day) => ({
    key: nextKey("day"),
    title: day.title,
    description: day.description ?? "",
    overnightCity: day.overnightCity ?? "",
    items: day.items.map((item): ItemDraft => {
      switch (item.kind) {
        case "HOTEL_STAY":
          return {
            key: nextKey("item"),
            kind: "HOTEL_STAY",
            hotelId: item.hotel.id,
            label: `${item.hotel.name}, ${item.hotel.city}`,
            available: item.hotel.available,
            nights: String(item.nights),
            rooms: String(item.rooms),
            mealPlan: item.mealPlan ?? "",
            roomDescription: item.roomDescription ?? "",
          };
        case "VEHICLE":
          return {
            key: nextKey("item"),
            kind: "VEHICLE",
            vehicleId: item.vehicle.id,
            label: `${item.vehicle.name} (${item.vehicle.seats} seats)`,
            available: item.vehicle.available,
            description: item.description ?? "",
          };
        case "ACTIVITY":
          return {
            key: nextKey("item"),
            kind: "ACTIVITY",
            title: item.title,
            description: item.description ?? "",
          };
        case "NOTE":
          return { key: nextKey("item"), kind: "NOTE", description: item.description };
      }
    }),
  }));
}

export function newDay(dayNumber: number): DayDraft {
  return {
    key: nextKey("day"),
    title: `Day ${dayNumber}`,
    description: "",
    overnightCity: "",
    items: [],
  };
}

export function newHotelStay(hotel: { id: string; label: string }): ItemDraft {
  return {
    key: nextKey("item"),
    kind: "HOTEL_STAY",
    hotelId: hotel.id,
    label: hotel.label,
    available: true,
    nights: "1",
    rooms: "1",
    mealPlan: "",
    roomDescription: "",
  };
}

export function newVehicle(vehicle: { id: string; label: string }): ItemDraft {
  return {
    key: nextKey("item"),
    kind: "VEHICLE",
    vehicleId: vehicle.id,
    label: vehicle.label,
    available: true,
    description: "",
  };
}

export function newActivity(title = "", description = ""): ItemDraft {
  return { key: nextKey("item"), kind: "ACTIVITY", title, description };
}

export function newNote(description = ""): ItemDraft {
  return { key: nextKey("item"), kind: "NOTE", description };
}

function replaceAt<T>(list: readonly T[], index: number, value: T): T[] {
  return list.map((entry, i) => (i === index ? value : entry));
}

function removeAt<T>(list: readonly T[], index: number): T[] {
  return list.filter((_, i) => i !== index);
}

/** Swaps the entry at `index` with its neighbour in direction `step` (-1 up, +1 down). Out of range: unchanged. */
function swapWith<T>(list: readonly T[], index: number, step: -1 | 1): T[] {
  const target = index + step;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return [...list];
  const next = [...list];
  const moving = next[index] as T;
  next[index] = next[target] as T;
  next[target] = moving;
  return next;
}

export function addDay(days: readonly DayDraft[]): DayDraft[] {
  return [...days, newDay(days.length + 1)];
}

export function removeDay(days: readonly DayDraft[], index: number): DayDraft[] {
  return removeAt(days, index);
}

export function moveDay(days: readonly DayDraft[], index: number, step: -1 | 1): DayDraft[] {
  return swapWith(days, index, step);
}

/** Item operations on one day. Each returns the day with its items changed; positions out of range are no-ops. */
export function addItemTo(day: DayDraft, item: ItemDraft): DayDraft {
  return { ...day, items: [...day.items, item] };
}

export function removeItemFrom(day: DayDraft, itemIndex: number): DayDraft {
  return { ...day, items: removeAt(day.items, itemIndex) };
}

export function moveItemIn(day: DayDraft, itemIndex: number, step: -1 | 1): DayDraft {
  return { ...day, items: swapWith(day.items, itemIndex, step) };
}

export function replaceItemIn(day: DayDraft, itemIndex: number, item: ItemDraft): DayDraft {
  return { ...day, items: replaceAt(day.items, itemIndex, item) };
}

/**
 * The day plan request body (without expectedVersion). Empty optional text is left out. A number that is not
 * a whole number stays NaN here; the editor checks the body with the contract schema before it sends.
 */
export function dayPlanPayload(days: readonly DayDraft[]): ReplaceDaysInput["days"] {
  return days.map((day) => ({
    title: day.title.trim(),
    ...(day.description.trim() ? { description: day.description.trim() } : {}),
    ...(day.overnightCity.trim() ? { overnightCity: day.overnightCity.trim() } : {}),
    items: day.items.map((item) => {
      switch (item.kind) {
        case "HOTEL_STAY":
          return {
            kind: "HOTEL_STAY" as const,
            hotelId: item.hotelId,
            nights: parseWhole(item.nights) ?? Number.NaN,
            rooms: parseWhole(item.rooms) ?? Number.NaN,
            ...(item.mealPlan ? { mealPlan: item.mealPlan } : {}),
            ...(item.roomDescription.trim()
              ? { roomDescription: item.roomDescription.trim() }
              : {}),
          };
        case "VEHICLE":
          return {
            kind: "VEHICLE" as const,
            vehicleId: item.vehicleId,
            ...(item.description.trim() ? { description: item.description.trim() } : {}),
          };
        case "ACTIVITY":
          return {
            kind: "ACTIVITY" as const,
            title: item.title.trim(),
            ...(item.description.trim() ? { description: item.description.trim() } : {}),
          };
        case "NOTE":
          return { kind: "NOTE" as const, description: item.description.trim() };
      }
    }),
  }));
}

/** Stable text of the plan, used to tell whether the draft differs from the saved plan. */
export function daysSignature(days: readonly DayDraft[]): string {
  return JSON.stringify(dayPlanPayload(days));
}
