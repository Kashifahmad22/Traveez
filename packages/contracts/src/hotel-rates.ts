/**
 * SUP-2: hotel room categories, contracts, seasonal rate cards and availability (D-085).
 * Orchestrator-owned.
 *
 * Every route works inside one hotel the caller can see under `hotels.view` record scope (ENG-1,
 * EMPLOYEE_ACCESS §4.5: a hotel manager with scope `assigned` sees only assigned hotels). A hotel,
 * room, contract, rate or availability period outside that scope, of another organisation or missing
 * → the identical 404. Writes need `hotels.edit` at the hotel's scope.
 *
 *   GET  /hotels/:id/rooms                       [hotels.view]  → roomCategoryListResultSchema
 *   POST /hotels/:id/rooms                       [hotels.edit]  → roomCategorySchema (201)
 *   PATCH /hotel-rooms/:id                       [hotels.edit]  → roomCategorySchema
 *   POST /hotel-rooms/:id/archive | /restore     [hotels.edit]  → roomCategorySchema
 *
 *   GET  /hotels/:id/availability?from&to        [hotels.view]  → availabilityListResultSchema
 *   POST /hotels/:id/availability                [hotels.edit]  → availabilityPeriodSchema (201)
 *   POST /hotel-availability/:id/remove          [hotels.edit]  → okResponseSchema
 *
 * Commercial data also needs `sensitive.hotel_rates` (checked in the service: 403 naming it, before
 * anything is read or written). Without it the routes below are refused and no other hotel response
 * carries a contract, rate or amount key (HOTEL_COMMERCIAL_KEY, checked by tests):
 *   GET  /hotels/:id/contracts                   [hotels.view]  → contractListResultSchema
 *   POST /hotels/:id/contracts                   [hotels.edit]  → hotelContractSchema (201)
 *   PATCH /hotel-contracts/:id                   [hotels.edit]  → hotelContractSchema
 *   POST /hotel-contracts/:id/cancel             [hotels.edit]  → hotelContractSchema
 *   GET  /hotels/:id/rates?…                     [hotels.view]  → rateListResultSchema
 *   POST /hotels/:id/rates                       [hotels.edit]  → hotelRateSchema (201)
 *   GET  /hotel-rates/:id/history                [hotels.view]  → rateHistorySchema
 *   POST /hotel-rates/:id/revise                 [hotels.edit]  → hotelRateSchema (201, the new row)
 *   POST /hotel-rates/:id/retire                 [hotels.edit]  → hotelRateSchema
 *
 * Rates (owner-approved, 15 Dec 2026): net rates per room per night, by room category, meal plan,
 * season (a named date range, both ends inclusive) and days of the week (weekend rates beside
 * weekday rates). Amounts are integer minor units of the rate's currency. A rate row is never
 * changed: revise creates a new ACTIVE row and marks the old one SUPERSEDED (linked both ways);
 * retire marks it RETIRED with a reason. Among ACTIVE rows of one room category and meal plan, no two
 * may share a date that both apply to (overlapping ranges AND a shared weekday) → 422 `rate_overlap`
 * (also enforced in PostgreSQL). A rate linked to a contract lies inside the contract's dates →
 * 422 `outside_contract`; a cancelled contract cannot take rates → 422 `contract_cancelled`.
 * Rates do not price quotations yet (owner-approved: a later milestone fills quotation costs).
 *
 * Contracts (owner-approved): dates, reference and notes, no file. Cancelling one with ACTIVE linked
 * rates → 422 `contract_has_active_rates`; changing its dates so a linked ACTIVE rate falls outside
 * → 422 `outside_contract`.
 *
 * Rooms: an archived room category keeps its rates for history but cannot take new rates or
 * availability periods → 422 `room_archived`; editing it → 422 `record_archived` (restore first). A room or availability period of another hotel → 404 like any other.
 *
 * Every write carries `expectedVersion` where it changes a row (409 when stale) and is audited in
 * the same transaction; rate and contract audit rows carry ids, dates, codes and the meal plan only,
 * never an amount or note text. Archived hotels refuse every write → 422 `record_archived`.
 */
import { z } from "zod";
import { calendarDateSchema, idSchema, instantSchema } from "./common.js";
import type { CrmRoute } from "./crm.js";
import { mealPlanSchema } from "./catalog.js";
import { currencyCodeSchema, nonNegativeMinorUnitsSchema } from "./money.js";

// ---- Shared ------------------------------------------------------------------------------

export const HOTEL_RATES_BUSINESS_RULE_CODES = [
  "record_archived",
  "room_archived",
  "already_archived",
  "not_archived",
  "rate_overlap",
  "rate_not_active",
  "outside_contract",
  "contract_cancelled",
  "contract_has_active_rates",
] as const;
export type HotelRatesBusinessRuleCode = (typeof HOTEL_RATES_BUSINESS_RULE_CODES)[number];

/** The longest rate or contract validity accepted, in days (both ends inclusive). */
export const MAX_VALIDITY_DAYS = 731;
/** The widest availability query window, in days. */
export const MAX_AVAILABILITY_WINDOW_DAYS = 366;

const expectedVersion = z.number().int().min(1);
const reason = z.string().trim().min(5).max(500);
const label = (max: number) => z.string().trim().min(1).max(max);
const employeeRef = z.strictObject({ employeeId: idSchema, name: z.string().min(1) });
const roomRef = z.strictObject({ id: idSchema, name: z.string().min(1), archived: z.boolean() });
const contractRef = z.strictObject({ id: idSchema, name: z.string().min(1) });

/** Days between two ISO dates, `to − from` (UTC calendar arithmetic, no time zones involved). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** ISO weekday of a calendar date: 1 = Monday … 7 = Sunday. */
export function isoWeekday(date: string): number {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

type Range = { validFrom: string; validTo: string };
const dateRange = <T extends z.ZodRawShape>(shape: T) =>
  z
    .strictObject({ ...shape, validFrom: calendarDateSchema, validTo: calendarDateSchema })
    .refine((r) => (r as Range).validTo >= (r as Range).validFrom, {
      path: ["validTo"],
      error: "validTo must be on or after validFrom",
    })
    .refine((r) => daysBetween((r as Range).validFrom, (r as Range).validTo) < MAX_VALIDITY_DAYS, {
      path: ["validTo"],
      error: `A validity may span at most ${MAX_VALIDITY_DAYS} days`,
    });

// ---- Days of the week ---------------------------------------------------------------------

export const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7] as const;
/** ISO weekdays, 1 = Monday … 7 = Sunday; at least one, no repeats, sent and returned ascending. */
export const weekdaysSchema = z
  .array(z.number().int().min(1).max(7))
  .min(1)
  .max(7)
  .refine((d) => d.every((x, i) => i === 0 || (d[i - 1] ?? 0) < x), {
    error: "List each day once, in order (1 = Monday … 7 = Sunday)",
  });

// ---- Room categories ----------------------------------------------------------------------

export const BED_TYPES = ["KING", "QUEEN", "DOUBLE", "TWIN", "SINGLE", "BUNK", "OTHER"] as const;
export const bedTypeSchema = z.enum(BED_TYPES);

const occupancy = {
  maxAdults: z.number().int().min(1).max(10),
  maxChildren: z.number().int().min(0).max(10),
  maxOccupancy: z.number().int().min(1).max(20),
};
const occupancyFits = (r: { maxAdults: number; maxChildren: number; maxOccupancy: number }) =>
  r.maxOccupancy >= r.maxAdults && r.maxOccupancy <= r.maxAdults + r.maxChildren;
const occupancyError = {
  path: ["maxOccupancy"],
  error: "maxOccupancy must be at least maxAdults and at most maxAdults + maxChildren",
};

export const createRoomCategoryRequestSchema = z
  .strictObject({
    name: label(120),
    ...occupancy,
    bedType: bedTypeSchema.optional(),
    description: label(1000).optional(),
  })
  .refine(occupancyFits, occupancyError);
export type CreateRoomCategoryRequest = z.infer<typeof createRoomCategoryRequestSchema>;

/** Occupancy is sent as a whole (all three) when it changes, so the rule can be checked. */
export const updateRoomCategoryRequestSchema = z
  .strictObject({
    expectedVersion,
    name: label(120).optional(),
    occupancy: z.strictObject(occupancy).refine(occupancyFits, occupancyError).optional(),
    bedType: bedTypeSchema.nullable().optional(),
    description: label(1000).nullable().optional(),
  })
  .refine((r) => Object.keys(r).some((k) => k !== "expectedVersion"), {
    error: "Nothing to update",
  });
export type UpdateRoomCategoryRequest = z.infer<typeof updateRoomCategoryRequestSchema>;

export const archiveRoomCategoryRequestSchema = z.strictObject({ expectedVersion, reason });
export const restoreRoomCategoryRequestSchema = z.strictObject({ expectedVersion, reason });

export const roomCategorySchema = z.strictObject({
  id: idSchema,
  hotelId: idSchema,
  name: z.string().min(1),
  maxAdults: z.number().int(),
  maxChildren: z.number().int(),
  maxOccupancy: z.number().int(),
  bedType: bedTypeSchema.nullable(),
  description: z.string().nullable(),
  archived: z.boolean(),
  version: z.number().int().min(1),
  createdAt: instantSchema,
  updatedAt: instantSchema,
});
export type RoomCategory = z.infer<typeof roomCategorySchema>;

export const roomCategoryListQuerySchema = z.strictObject({
  includeArchived: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});
/** All room categories of the hotel, by name (a hotel has few; no paging). */
export const roomCategoryListResultSchema = z.strictObject({ items: z.array(roomCategorySchema) });

// ---- Contracts ----------------------------------------------------------------------------

export const CONTRACT_STATUSES = ["ACTIVE", "CANCELLED"] as const;
export const contractStatusSchema = z.enum(CONTRACT_STATUSES);

export const createContractRequestSchema = dateRange({
  name: label(120),
  /** The hotel's own contract number, if any. */
  reference: label(100).optional(),
  notes: label(2000).optional(),
});
export type CreateContractRequest = z.infer<typeof createContractRequestSchema>;

/** Dates are sent together when they change, so the range can be checked. */
export const updateContractRequestSchema = z
  .strictObject({
    expectedVersion,
    name: label(120).optional(),
    reference: label(100).nullable().optional(),
    notes: label(2000).nullable().optional(),
    validity: dateRange({}).optional(),
  })
  .refine((r) => Object.keys(r).some((k) => k !== "expectedVersion"), {
    error: "Nothing to update",
  });
export type UpdateContractRequest = z.infer<typeof updateContractRequestSchema>;

export const cancelContractRequestSchema = z.strictObject({ expectedVersion, reason });

export const hotelContractSchema = z.strictObject({
  id: idSchema,
  hotelId: idSchema,
  name: z.string().min(1),
  reference: z.string().nullable(),
  notes: z.string().nullable(),
  validFrom: calendarDateSchema,
  validTo: calendarDateSchema,
  status: contractStatusSchema,
  cancelReason: z.string().nullable(),
  activeRateCount: z.number().int().min(0),
  createdBy: employeeRef,
  version: z.number().int().min(1),
  createdAt: instantSchema,
  updatedAt: instantSchema,
});
export type HotelContract = z.infer<typeof hotelContractSchema>;

/** Every contract of the hotel, newest validFrom first (few per hotel; no paging). */
export const contractListResultSchema = z.strictObject({ items: z.array(hotelContractSchema) });

// ---- Rates --------------------------------------------------------------------------------

export const RATE_STATUSES = ["ACTIVE", "SUPERSEDED", "RETIRED"] as const;
export const rateStatusSchema = z.enum(RATE_STATUSES);

const amount = nonNegativeMinorUnitsSchema;
/** The amounts of one rate, per room per night, in the rate's currency. null = not offered. */
const rateAmounts = {
  currency: currencyCodeSchema,
  singleMinor: amount,
  doubleMinor: amount,
  extraAdultMinor: amount.nullable(),
  childWithBedMinor: amount.nullable(),
  childNoBedMinor: amount.nullable(),
};
/** In requests the three optional amounts may be left out, meaning "not offered". */
const rateAmountsInput = {
  ...rateAmounts,
  extraAdultMinor: amount.nullable().default(null),
  childWithBedMinor: amount.nullable().default(null),
  childNoBedMinor: amount.nullable().default(null),
};

export const rateInputSchema = dateRange({
  roomCategoryId: idSchema,
  mealPlan: mealPlanSchema,
  seasonName: label(80),
  days: weekdaysSchema.default([...ALL_DAYS]),
  ...rateAmountsInput,
  /** Whether the hotel's amounts already include its GST. Never used to compute tax here. */
  taxInclusive: z.boolean(),
  contractId: idSchema.nullable().default(null),
});
export type RateInput = z.infer<typeof rateInputSchema>;
export const createRateRequestSchema = rateInputSchema;

/** A revision is a whole new rate (every field) plus the version of the row it replaces. */
export const reviseRateRequestSchema = z.strictObject({
  expectedVersion,
  reason,
  rate: rateInputSchema,
});
export type ReviseRateRequest = z.infer<typeof reviseRateRequestSchema>;

export const retireRateRequestSchema = z.strictObject({ expectedVersion, reason });

export const hotelRateSchema = z.strictObject({
  id: idSchema,
  hotelId: idSchema,
  roomCategory: roomRef,
  mealPlan: mealPlanSchema,
  seasonName: z.string().min(1),
  validFrom: calendarDateSchema,
  validTo: calendarDateSchema,
  days: weekdaysSchema,
  ...rateAmounts,
  taxInclusive: z.boolean(),
  contract: contractRef.nullable(),
  status: rateStatusSchema,
  /** The row this one replaced, and the row that replaced it. */
  supersedesId: idSchema.nullable(),
  supersededById: idSchema.nullable(),
  /** The revise or retire reason that ended this row. */
  endReason: z.string().nullable(),
  createdBy: employeeRef,
  version: z.number().int().min(1),
  createdAt: instantSchema,
});
export type HotelRate = z.infer<typeof hotelRateSchema>;

export const rateListQuerySchema = z.strictObject({
  roomCategoryId: idSchema.optional(),
  mealPlan: mealPlanSchema.optional(),
  /** Only rates that apply on this date (inside the range and on its weekday). */
  appliesOn: calendarDateSchema.optional(),
  /** Default ACTIVE only; "all" adds SUPERSEDED and RETIRED rows. */
  status: z.enum(["active", "all"]).default("active"),
});
export type RateListQuery = z.infer<typeof rateListQuerySchema>;

/** Ordered by room category name, meal plan, validFrom, first day; a hotel's card fits one page. */
export const rateListResultSchema = z.strictObject({ items: z.array(hotelRateSchema) });

/** The whole revision chain a rate belongs to, oldest first. */
export const rateHistorySchema = z.strictObject({ items: z.array(hotelRateSchema).min(1) });

/** True when the rate applies on `date`: inside its range and on one of its days. */
export function rateAppliesOn(
  r: { validFrom: string; validTo: string; days: readonly number[] },
  date: string,
): boolean {
  return r.validFrom <= date && date <= r.validTo && r.days.includes(isoWeekday(date));
}

/**
 * True when two rates of the same room category and meal plan both apply on some date: their ranges
 * overlap AND, within the overlap, a date falls on a day both include. A short overlap may contain no
 * such date (e.g. one day, a Monday, against a weekend-only rate), so the overlap's weekdays count.
 */
export function ratesConflict(
  a: { validFrom: string; validTo: string; days: readonly number[] },
  b: { validFrom: string; validTo: string; days: readonly number[] },
): boolean {
  const from = a.validFrom > b.validFrom ? a.validFrom : b.validFrom;
  const to = a.validTo < b.validTo ? a.validTo : b.validTo;
  if (from > to) return false;
  const shared = a.days.filter((d) => b.days.includes(d));
  if (shared.length === 0) return false;
  const span = daysBetween(from, to) + 1;
  if (span >= 7) return true;
  const first = isoWeekday(from);
  for (let i = 0; i < span; i++) if (shared.includes(((first - 1 + i) % 7) + 1)) return true;
  return false;
}

// ---- Availability -------------------------------------------------------------------------

export const AVAILABILITY_STATUSES = ["AVAILABLE", "ON_REQUEST", "STOP_SALE"] as const;
export const availabilityStatusSchema = z.enum(AVAILABILITY_STATUSES);

export const createAvailabilityRequestSchema = z
  .strictObject({
    /** null = the whole hotel. */
    roomCategoryId: idSchema.nullable().default(null),
    dateFrom: calendarDateSchema,
    dateTo: calendarDateSchema,
    status: availabilityStatusSchema,
    note: label(500).optional(),
  })
  .refine((r) => r.dateTo >= r.dateFrom, {
    path: ["dateTo"],
    error: "dateTo must be on or after dateFrom",
  })
  .refine((r) => daysBetween(r.dateFrom, r.dateTo) < MAX_AVAILABILITY_WINDOW_DAYS, {
    path: ["dateTo"],
    error: `A period may span at most ${MAX_AVAILABILITY_WINDOW_DAYS} days`,
  });
export type CreateAvailabilityRequest = z.infer<typeof createAvailabilityRequestSchema>;

export const availabilityPeriodSchema = z.strictObject({
  id: idSchema,
  hotelId: idSchema,
  roomCategory: roomRef.nullable(),
  dateFrom: calendarDateSchema,
  dateTo: calendarDateSchema,
  status: availabilityStatusSchema,
  note: z.string().nullable(),
  createdBy: employeeRef,
  createdAt: instantSchema,
});
export type AvailabilityPeriod = z.infer<typeof availabilityPeriodSchema>;

/**
 * Periods that touch [from, to], by dateFrom then createdAt. Periods may overlap: the newest one that
 * covers a date wins for that date and room (a whole-hotel period counts for every room).
 */
export const availabilityQuerySchema = z
  .strictObject({ from: calendarDateSchema, to: calendarDateSchema })
  .refine((q) => q.to >= q.from, { path: ["to"], error: "to must be on or after from" })
  .refine((q) => daysBetween(q.from, q.to) < MAX_AVAILABILITY_WINDOW_DAYS, {
    path: ["to"],
    error: `Ask for at most ${MAX_AVAILABILITY_WINDOW_DAYS} days`,
  });
export const availabilityListResultSchema = z.strictObject({
  items: z.array(availabilityPeriodSchema),
});

/**
 * The status that holds for a room on a date: the newest period (by createdAt) covering the date for
 * that room or the whole hotel; AVAILABLE when none does.
 */
export function availabilityOn(
  periods: readonly {
    roomCategory: { id: string } | null;
    dateFrom: string;
    dateTo: string;
    status: z.infer<typeof availabilityStatusSchema>;
    createdAt: string;
  }[],
  roomCategoryId: string,
  date: string,
): z.infer<typeof availabilityStatusSchema> {
  let best: (typeof periods)[number] | undefined;
  for (const p of periods) {
    if (p.dateFrom > date || p.dateTo < date) continue;
    if (p.roomCategory !== null && p.roomCategory.id !== roomCategoryId) continue;
    if (best === undefined || p.createdAt > best.createdAt) best = p;
  }
  return best?.status ?? "AVAILABLE";
}

// ---- Forbidden keys -------------------------------------------------------------------------

/** Keys that must never appear in a hotel, room or availability response (no commercial data). */
export const HOTEL_COMMERCIAL_KEY =
  /rate|contract|minor|amount|paise|price|cost|margin|single|double|extraAdult|child(With|No)Bed|taxInclusive/i;

// ---- Routes ---------------------------------------------------------------------------------

/** Routes whose service also requires `sensitive.hotel_rates`. */
export const HOTEL_RATES_SENSITIVE_ROUTES: readonly string[] = Object.freeze([
  "GET /hotels/:id/contracts",
  "POST /hotels/:id/contracts",
  "PATCH /hotel-contracts/:id",
  "POST /hotel-contracts/:id/cancel",
  "GET /hotels/:id/rates",
  "POST /hotels/:id/rates",
  "GET /hotel-rates/:id/history",
  "POST /hotel-rates/:id/revise",
  "POST /hotel-rates/:id/retire",
]);

export const HOTEL_RATES_ROUTES: readonly CrmRoute[] = Object.freeze([
  { method: "GET", path: "/hotels/:id/rooms", permission: "hotels.view" },
  { method: "POST", path: "/hotels/:id/rooms", permission: "hotels.edit" },
  { method: "PATCH", path: "/hotel-rooms/:id", permission: "hotels.edit" },
  { method: "POST", path: "/hotel-rooms/:id/archive", permission: "hotels.edit" },
  { method: "POST", path: "/hotel-rooms/:id/restore", permission: "hotels.edit" },
  { method: "GET", path: "/hotels/:id/availability", permission: "hotels.view" },
  { method: "POST", path: "/hotels/:id/availability", permission: "hotels.edit" },
  { method: "POST", path: "/hotel-availability/:id/remove", permission: "hotels.edit" },
  { method: "GET", path: "/hotels/:id/contracts", permission: "hotels.view" },
  { method: "POST", path: "/hotels/:id/contracts", permission: "hotels.edit" },
  { method: "PATCH", path: "/hotel-contracts/:id", permission: "hotels.edit" },
  { method: "POST", path: "/hotel-contracts/:id/cancel", permission: "hotels.edit" },
  { method: "GET", path: "/hotels/:id/rates", permission: "hotels.view" },
  { method: "POST", path: "/hotels/:id/rates", permission: "hotels.edit" },
  { method: "GET", path: "/hotel-rates/:id/history", permission: "hotels.view" },
  { method: "POST", path: "/hotel-rates/:id/revise", permission: "hotels.edit" },
  { method: "POST", path: "/hotel-rates/:id/retire", permission: "hotels.edit" },
]);
