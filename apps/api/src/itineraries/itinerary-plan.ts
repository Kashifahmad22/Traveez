/**
 * The day plan of an itinerary (ENG-2-BE, D-075): one canonical value shape for the request, the
 * stored rows and the duplicate, so a no-op PUT can be detected by comparing them, and the catalogue
 * availability rule (ENG-1 selection) is applied to the references that are new in a plan.
 */
import {
  CATALOG_ITEM_NOT_AVAILABLE,
  type replaceItineraryDaysRequestSchema,
} from "@ghar/contracts";
import type { z } from "zod";
import { InvalidInputException } from "../access/exceptions";
import type { Tx } from "../db/prisma.service";
import type { ItineraryItemKind, MealPlan } from "../generated/prisma/client";
import { selectableHotels, selectableVehicles } from "../catalog/catalog-selection";

type DayPlanInput = z.output<typeof replaceItineraryDaysRequestSchema>["days"][number];

/** One item in the database shape: every column present, null when the kind does not use it. */
export interface PlanItemValues {
  kind: ItineraryItemKind;
  hotelId: string | null;
  vehicleId: string | null;
  nights: number | null;
  rooms: number | null;
  mealPlan: MealPlan | null;
  roomDescription: string | null;
  title: string | null;
  description: string | null;
}

export interface PlanDayValues {
  title: string;
  description: string | null;
  overnightCity: string | null;
  items: PlanItemValues[];
}

/** The request's day plan in the database shape (dayNo and sortOrder follow the array positions). */
export function planFromInput(days: DayPlanInput[]): PlanDayValues[] {
  return days.map((d) => ({
    title: d.title,
    description: d.description ?? null,
    overnightCity: d.overnightCity ?? null,
    items: d.items.map((it): PlanItemValues => {
      const none = {
        hotelId: null,
        vehicleId: null,
        nights: null,
        rooms: null,
        mealPlan: null,
        roomDescription: null,
        title: null,
        description: null,
      };
      switch (it.kind) {
        case "HOTEL_STAY":
          return {
            ...none,
            kind: "HOTEL_STAY",
            hotelId: it.hotelId,
            nights: it.nights,
            rooms: it.rooms,
            mealPlan: it.mealPlan ?? null,
            roomDescription: it.roomDescription ?? null,
          };
        case "VEHICLE":
          return {
            ...none,
            kind: "VEHICLE",
            vehicleId: it.vehicleId,
            description: it.description ?? null,
          };
        case "ACTIVITY":
          return {
            ...none,
            kind: "ACTIVITY",
            title: it.title,
            description: it.description ?? null,
          };
        case "NOTE":
          return { ...none, kind: "NOTE", description: it.description };
      }
    }),
  }));
}

/** The stored plan in the same shape, from the rows of one itinerary (already ordered). */
export function planFromRows(
  days: {
    title: string;
    description: string | null;
    overnightCity: string | null;
    items: PlanItemValues[];
  }[],
): PlanDayValues[] {
  return days.map((d) => ({
    title: d.title,
    description: d.description,
    overnightCity: d.overnightCity,
    items: d.items.map((it) => ({
      kind: it.kind,
      hotelId: it.hotelId,
      vehicleId: it.vehicleId,
      nights: it.nights,
      rooms: it.rooms,
      mealPlan: it.mealPlan,
      roomDescription: it.roomDescription,
      title: it.title,
      description: it.description,
    })),
  }));
}

/** Field order fixed here, so two plans compare equal whatever order their objects were built in. */
function canonical(days: PlanDayValues[]): unknown[] {
  return days.map((d) => [
    d.title,
    d.description,
    d.overnightCity,
    d.items.map((it) => [
      it.kind,
      it.hotelId,
      it.vehicleId,
      it.nights,
      it.rooms,
      it.mealPlan,
      it.roomDescription,
      it.title,
      it.description,
    ]),
  ]);
}

export function samePlan(a: PlanDayValues[], b: PlanDayValues[]): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

export function planCounts(days: PlanDayValues[]): { dayCount: number; itemCount: number } {
  return {
    dayCount: days.length,
    itemCount: days.reduce((n, d) => n + d.items.length, 0),
  };
}

/**
 * Catalogue rule (ENG-2-BE). A hotel or vehicle that is NOT already referenced by this itinerary's
 * current plan must be selectable (ENG-1 selection: active record of this organisation, active
 * supplier). Kept references may stay even when archived since. Every refusal is the same field error
 * at the item's path, so nothing about the catalogue record leaks.
 */
export async function assertCatalogAvailable(
  tx: Tx,
  organizationId: string,
  days: PlanDayValues[],
  current: { hotelIds: readonly string[]; vehicleIds: readonly string[] },
): Promise<void> {
  const currentHotels = new Set(current.hotelIds);
  const currentVehicles = new Set(current.vehicleIds);
  const newHotels = new Set<string>();
  const newVehicles = new Set<string>();
  for (const d of days)
    for (const it of d.items) {
      if (it.hotelId && !currentHotels.has(it.hotelId)) newHotels.add(it.hotelId);
      if (it.vehicleId && !currentVehicles.has(it.vehicleId)) newVehicles.add(it.vehicleId);
    }
  if (newHotels.size === 0 && newVehicles.size === 0) return;

  const okHotels = new Set(
    newHotels.size === 0
      ? []
      : (
          await tx.hotel.findMany({
            where: { AND: [selectableHotels(organizationId), { id: { in: [...newHotels] } }] },
            select: { id: true },
          })
        ).map((h) => h.id),
  );
  const okVehicles = new Set(
    newVehicles.size === 0
      ? []
      : (
          await tx.vehicle.findMany({
            where: { AND: [selectableVehicles(organizationId), { id: { in: [...newVehicles] } }] },
            select: { id: true },
          })
        ).map((v) => v.id),
  );

  const errors: { path: string; code: string; message: string }[] = [];
  days.forEach((d, i) =>
    d.items.forEach((it, j) => {
      if (it.hotelId && newHotels.has(it.hotelId) && !okHotels.has(it.hotelId)) {
        errors.push({
          path: `days.${i}.items.${j}.hotelId`,
          code: CATALOG_ITEM_NOT_AVAILABLE,
          message: "This hotel is not available for selection",
        });
      }
      if (it.vehicleId && newVehicles.has(it.vehicleId) && !okVehicles.has(it.vehicleId)) {
        errors.push({
          path: `days.${i}.items.${j}.vehicleId`,
          code: CATALOG_ITEM_NOT_AVAILABLE,
          message: "This vehicle is not available for selection",
        });
      }
    }),
  );
  if (errors.length > 0) throw new InvalidInputException(errors);
}

/**
 * Availability of the references of a plan (display only): which hotels and vehicles are selectable
 * right now. Uses the same selection filter as the picker, so `available` can never disagree with it.
 */
export async function availabilityOf(
  tx: Tx,
  organizationId: string,
  hotelIds: readonly string[],
  vehicleIds: readonly string[],
): Promise<{ hotelIds: Set<string>; vehicleIds: Set<string> }> {
  const hotels =
    hotelIds.length === 0
      ? []
      : await tx.hotel.findMany({
          where: { AND: [selectableHotels(organizationId), { id: { in: [...hotelIds] } }] },
          select: { id: true },
        });
  const vehicles =
    vehicleIds.length === 0
      ? []
      : await tx.vehicle.findMany({
          where: { AND: [selectableVehicles(organizationId), { id: { in: [...vehicleIds] } }] },
          select: { id: true },
        });
  return {
    hotelIds: new Set(hotels.map((h) => h.id)),
    vehicleIds: new Set(vehicles.map((v) => v.id)),
  };
}
