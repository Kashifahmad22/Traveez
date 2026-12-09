/**
 * Views of itineraries (ENG-2-BE, D-075). Strict wire shapes come from packages/contracts
 * (itinerarySummarySchema, itineraryDetailSchema); this file only maps rows to them. Hotels and
 * vehicles are shown through the cost-free selection subset (id, name, city/type, star/seats) plus
 * `available`; no supplier is ever joined and no price, cost, rate or tax exists in an itinerary.
 */
import type {
  ITINERARY_ALLOWED_ACTIONS,
  ItineraryDetail,
  ItineraryItem,
  ItinerarySummary,
} from "@ghar/contracts";
import type { Prisma } from "../generated/prisma/client";

export type ItineraryAllowedAction = (typeof ITINERARY_ALLOWED_ACTIONS)[number];

const DAY_MS = 86_400_000;

/** The list summary: no days, no owner. */
export const ITINERARY_SUMMARY_SELECT = {
  id: true,
  enquiryId: true,
  optionNo: true,
  title: true,
  status: true,
  destinations: true,
  travelStart: true,
  travelEnd: true,
  nights: true,
  archivedAt: true,
  updatedAt: true,
  _count: { select: { days: true } },
} satisfies Prisma.ItinerarySelect;

export type ItinerarySummaryRow = Prisma.ItineraryGetPayload<{
  select: typeof ITINERARY_SUMMARY_SELECT;
}>;

/**
 * The detail include. Hotel and vehicle references carry only the selection columns; the enquiry
 * carries only the archive flags (they decide which actions are offered).
 */
export const ITINERARY_DETAIL_INCLUDE = {
  owner: { select: { id: true, name: true } },
  enquiry: { select: { archivedAt: true, customer: { select: { archivedAt: true } } } },
  days: {
    orderBy: { dayNo: "asc" },
    include: {
      items: {
        orderBy: { sortOrder: "asc" },
        include: {
          hotel: { select: { id: true, name: true, city: true, starCategory: true } },
          vehicle: { select: { id: true, name: true, vehicleType: true, seats: true } },
        },
      },
    },
  },
} satisfies Prisma.ItineraryInclude;

export type ItineraryDetailRow = Prisma.ItineraryGetPayload<{
  include: typeof ITINERARY_DETAIL_INCLUDE;
}>;

/** Which referenced hotels and vehicles are selectable right now (record and supplier active). */
export interface Availability {
  hotelIds: ReadonlySet<string>;
  vehicleIds: ReadonlySet<string>;
}

/** `YYYY-MM-DD` of a DATE column (UTC midnight), or null. */
function isoDate(d: Date | null): string | null {
  return d === null ? null : d.toISOString().slice(0, 10);
}

/** Calendar date of a day: travelStart + (dayNo - 1). Computed, never stored; null without travelStart. */
export function dayDate(travelStart: Date | null, dayNo: number): string | null {
  if (travelStart === null) return null;
  return isoDate(new Date(travelStart.getTime() + (dayNo - 1) * DAY_MS));
}

export function summaryOf(row: ItinerarySummaryRow): ItinerarySummary {
  return {
    id: row.id,
    enquiryId: row.enquiryId,
    optionNo: row.optionNo,
    title: row.title,
    status: row.status,
    destinations: [...row.destinations],
    travelStart: isoDate(row.travelStart),
    travelEnd: isoDate(row.travelEnd),
    nights: row.nights,
    dayCount: row._count.days,
    archived: row.archivedAt !== null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function itemOf(
  it: ItineraryDetailRow["days"][number]["items"][number],
  avail: Availability,
): ItineraryItem {
  switch (it.kind) {
    case "HOTEL_STAY": {
      const hotel = it.hotel;
      if (!hotel) throw new Error(`itinerary item ${it.id} has no hotel`);
      return {
        kind: "HOTEL_STAY",
        id: it.id,
        hotel: {
          id: hotel.id,
          name: hotel.name,
          city: hotel.city,
          starCategory: hotel.starCategory,
          available: avail.hotelIds.has(hotel.id),
        },
        nights: it.nights ?? 0,
        rooms: it.rooms ?? 0,
        mealPlan: it.mealPlan,
        roomDescription: it.roomDescription,
      };
    }
    case "VEHICLE": {
      const vehicle = it.vehicle;
      if (!vehicle) throw new Error(`itinerary item ${it.id} has no vehicle`);
      return {
        kind: "VEHICLE",
        id: it.id,
        vehicle: {
          id: vehicle.id,
          name: vehicle.name,
          vehicleType: vehicle.vehicleType,
          seats: vehicle.seats,
          available: avail.vehicleIds.has(vehicle.id),
        },
        description: it.description,
      };
    }
    case "ACTIVITY":
      return {
        kind: "ACTIVITY",
        id: it.id,
        title: it.title ?? "",
        description: it.description,
      };
    case "NOTE":
      return { kind: "NOTE", id: it.id, description: it.description ?? "" };
  }
}

export function detailOf(
  row: ItineraryDetailRow,
  avail: Availability,
  allowedActions: ItineraryAllowedAction[],
): ItineraryDetail {
  const days = row.days.map((d) => ({
    id: d.id,
    dayNo: d.dayNo,
    date: dayDate(row.travelStart, d.dayNo),
    title: d.title,
    description: d.description,
    overnightCity: d.overnightCity,
    items: d.items.map((it) => itemOf(it, avail)),
  }));
  return {
    id: row.id,
    enquiryId: row.enquiryId,
    optionNo: row.optionNo,
    title: row.title,
    status: row.status,
    destinations: [...row.destinations],
    travelStart: isoDate(row.travelStart),
    travelEnd: isoDate(row.travelEnd),
    nights: row.nights,
    dayCount: row.days.length,
    archived: row.archivedAt !== null,
    updatedAt: row.updatedAt.toISOString(),
    adults: row.adults,
    childAges: [...row.childAges],
    infants: row.infants,
    summary: row.summary,
    inclusions: [...row.inclusions],
    exclusions: [...row.exclusions],
    days,
    owner: { employeeId: row.owner.id, name: row.owner.name },
    createdAt: row.createdAt.toISOString(),
    version: row.version,
    allowedActions,
  };
}

/** The hotel and vehicle ids a detail row refers to (for the availability lookup). */
export function referencedIds(row: ItineraryDetailRow): {
  hotelIds: string[];
  vehicleIds: string[];
} {
  const hotelIds: string[] = [];
  const vehicleIds: string[] = [];
  for (const d of row.days)
    for (const it of d.items) {
      if (it.hotelId) hotelIds.push(it.hotelId);
      if (it.vehicleId) vehicleIds.push(it.vehicleId);
    }
  return { hotelIds, vehicleIds };
}

/**
 * Actions the caller may take now. Everything is closed while the enquiry or its customer is
 * archived, except archive. An archived itinerary offers restore only.
 */
export function allowedActionsOf(
  row: { archivedAt: Date | null },
  closed: boolean,
  can: { edit: boolean; remove: boolean; duplicate: boolean },
): ItineraryAllowedAction[] {
  const out: ItineraryAllowedAction[] = [];
  if (row.archivedAt === null) {
    if (!closed && can.edit) out.push("edit");
    if (!closed && can.duplicate) out.push("duplicate");
    if (can.remove) out.push("archive");
  } else if (!closed && can.remove) {
    out.push("restore");
  }
  return out;
}
