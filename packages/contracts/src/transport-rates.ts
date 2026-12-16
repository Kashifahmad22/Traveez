/**
 * SUP-3: transport rates with extra charges, and vehicle availability (D-086). Orchestrator-owned.
 *
 * Every route works inside one vehicle (ENG-1 fleet record) the caller can see under `transport.view`
 * record scope. At scope `assigned` a transport manager sees the vehicles of the transport vendors
 * actively assigned to them (ResourceAssignment TRANSPORT_VENDOR on the vehicle's supplier; the
 * vendor directory honours the same assignment). A vehicle, rate or availability period outside that
 * scope, of another organisation or missing → the identical 404. Writes need `transport.edit`.
 *
 *   GET  /transport/vehicles/:id/availability?from&to [transport.view] → vehicleAvailabilityListResultSchema
 *   POST /transport/vehicles/:id/availability         [transport.edit] → vehicleAvailabilityPeriodSchema (201)
 *   POST /transport-availability/:id/remove           [transport.edit] → okResponseSchema
 *
 * Rates also need `sensitive.transport_costs` (checked in the service: 403 naming it, before anything
 * is read or written). Without it no vehicle or availability response carries a rate, charge or
 * amount key (TRANSPORT_COMMERCIAL_KEY, checked by tests):
 *   GET  /transport/vehicles/:id/rates?…              [transport.view] → transportRateListResultSchema
 *   POST /transport/vehicles/:id/rates                [transport.edit] → transportRateSchema (201)
 *   GET  /transport-rates/:id/history                 [transport.view] → transportRateHistorySchema
 *   POST /transport-rates/:id/revise                  [transport.edit] → transportRateSchema (201, new row)
 *   POST /transport-rates/:id/retire                  [transport.edit] → transportRateSchema
 *
 * Rates (PRODUCT_REQUIREMENTS §3, DATABASE_DESIGN §4): net vendor rates per vehicle, on one basis:
 *   PER_DAY       amount per day; optional km included per day and the price of each extra km
 *   PER_KM        amount per km; optional minimum km billed per day
 *   PER_TRANSFER  amount per one-way transfer between two named places (both required)
 *   PACKAGE       amount for a named package (e.g. a sightseeing day); optional km included in the
 *                 whole package, extra-km price and route
 * with a validity (both ends inclusive) and days of the week, like hotel rates (D-085). Amounts are
 * integer minor units of the rate's currency. Extra charges (driver allowance, night charge, toll,
 * parking, state permit, other) belong to the rate row and are revised with it; each type at most
 * once; AT_ACTUALS charges carry no amount. A rate row is never changed: revise creates a new ACTIVE
 * row and marks the old SUPERSEDED (linked both ways); retire marks it RETIRED with a reason. Among
 * ACTIVE rows of one vehicle with the same `transportRateKey`, no two may apply on the same date →
 * 422 `rate_overlap` (also enforced in PostgreSQL). Rates do not price quotations yet.
 *
 * Every write that changes a row carries `expectedVersion` (409 when stale) and is audited in the same
 * transaction; rate audit rows carry ids, dates, basis and charge types only, never an amount, route or
 * name. Archived vehicles refuse every write → 422 `record_archived`.
 */
import { z } from "zod";
import { calendarDateSchema, idSchema, instantSchema } from "./common.js";
import type { CrmRoute } from "./crm.js";
import {
  ALL_DAYS,
  MAX_AVAILABILITY_WINDOW_DAYS,
  MAX_VALIDITY_DAYS,
  daysBetween,
  ratesConflict,
  weekdaysSchema,
} from "./hotel-rates.js";
import { currencyCodeSchema, nonNegativeMinorUnitsSchema } from "./money.js";

// ---- Shared ------------------------------------------------------------------------------

export const TRANSPORT_RATES_BUSINESS_RULE_CODES = [
  "record_archived",
  "rate_overlap",
  "rate_not_active",
] as const;
export type TransportRatesBusinessRuleCode = (typeof TRANSPORT_RATES_BUSINESS_RULE_CODES)[number];

/** Upper bound for km fields (included km, minimum km per day). */
export const MAX_KM = 5000;

const expectedVersion = z.number().int().min(1);
const reason = z.string().trim().min(5).max(500);
const label = (max: number) => z.string().trim().min(1).max(max);
const employeeRef = z.strictObject({ employeeId: idSchema, name: z.string().min(1) });
const amount = nonNegativeMinorUnitsSchema;
const km = z.number().int().min(0).max(MAX_KM);

// ---- Charges ------------------------------------------------------------------------------

export const TRANSPORT_CHARGE_TYPES = [
  "DRIVER_ALLOWANCE",
  "NIGHT_CHARGE",
  "TOLL",
  "PARKING",
  "STATE_PERMIT",
  "OTHER",
] as const;
export const transportChargeTypeSchema = z.enum(TRANSPORT_CHARGE_TYPES);
/** Each type at most once, so a rate carries at most one charge per type. */
export const MAX_CHARGES_PER_RATE = TRANSPORT_CHARGE_TYPES.length;

export const TRANSPORT_CHARGE_BASES = ["PER_DAY", "PER_NIGHT", "PER_TRIP", "AT_ACTUALS"] as const;
export const transportChargeBasisSchema = z.enum(TRANSPORT_CHARGE_BASES);

const chargeShape = {
  type: transportChargeTypeSchema,
  basis: transportChargeBasisSchema,
  /** null exactly when the basis is AT_ACTUALS. */
  amountMinor: amount.nullable(),
};

export const transportChargeInputSchema = z
  .strictObject({
    ...chargeShape,
    /** Required for OTHER, refused otherwise. */
    label: label(80).optional(),
  })
  .superRefine((c, ctx) => {
    if ((c.basis === "AT_ACTUALS") !== (c.amountMinor === null))
      ctx.addIssue({
        code: "custom",
        path: ["amountMinor"],
        message: "Give an amount unless the charge is at actuals",
      });
    if ((c.type === "OTHER") !== (c.label !== undefined))
      ctx.addIssue({
        code: "custom",
        path: ["label"],
        message: "Name an OTHER charge, and only that",
      });
  });
export type TransportChargeInput = z.infer<typeof transportChargeInputSchema>;

export const transportChargeSchema = z.strictObject({
  ...chargeShape,
  label: z.string().nullable(),
});
export type TransportCharge = z.infer<typeof transportChargeSchema>;

// ---- Rates --------------------------------------------------------------------------------

export const TRANSPORT_RATE_BASES = ["PER_DAY", "PER_KM", "PER_TRANSFER", "PACKAGE"] as const;
export const transportRateBasisSchema = z.enum(TRANSPORT_RATE_BASES);
export type TransportRateBasis = z.infer<typeof transportRateBasisSchema>;

export const TRANSPORT_RATE_STATUSES = ["ACTIVE", "SUPERSEDED", "RETIRED"] as const;
export const transportRateStatusSchema = z.enum(TRANSPORT_RATE_STATUSES);

/** Which optional fields each basis takes (anything else must be null). */
const FIELDS_BY_BASIS: Record<TransportRateBasis, readonly string[]> = {
  PER_DAY: ["includedKm", "extraKmMinor"],
  PER_KM: ["minKmPerDay"],
  PER_TRANSFER: ["routeFrom", "routeTo"],
  PACKAGE: ["includedKm", "extraKmMinor", "routeFrom", "routeTo"],
};
const OPTIONAL_FIELDS = [
  "includedKm",
  "extraKmMinor",
  "minKmPerDay",
  "routeFrom",
  "routeTo",
] as const;

type Range = { validFrom: string; validTo: string };

export const transportRateInputSchema = z
  .strictObject({
    basis: transportRateBasisSchema,
    /** Season or package name, e.g. "Winter local" or "North Goa sightseeing". */
    name: label(80),
    routeFrom: label(120).nullable().default(null),
    routeTo: label(120).nullable().default(null),
    validFrom: calendarDateSchema,
    validTo: calendarDateSchema,
    days: weekdaysSchema.default([...ALL_DAYS]),
    currency: currencyCodeSchema,
    amountMinor: amount,
    includedKm: km.nullable().default(null),
    extraKmMinor: amount.nullable().default(null),
    minKmPerDay: km.nullable().default(null),
    charges: z.array(transportChargeInputSchema).max(MAX_CHARGES_PER_RATE).default([]),
    /** Whether the vendor's amounts already include its GST. Never used to compute tax here. */
    taxInclusive: z.boolean(),
  })
  .superRefine((r, ctx) => {
    const range = r as Range;
    if (range.validTo < range.validFrom)
      ctx.addIssue({
        code: "custom",
        path: ["validTo"],
        message: "validTo must be on or after validFrom",
      });
    else if (daysBetween(range.validFrom, range.validTo) >= MAX_VALIDITY_DAYS)
      ctx.addIssue({
        code: "custom",
        path: ["validTo"],
        message: `A validity may span at most ${MAX_VALIDITY_DAYS} days`,
      });
    const allowed = FIELDS_BY_BASIS[r.basis];
    for (const f of OPTIONAL_FIELDS)
      if (r[f] !== null && !allowed.includes(f))
        ctx.addIssue({ code: "custom", path: [f], message: `Not used with basis ${r.basis}` });
    if (r.basis === "PER_TRANSFER")
      for (const f of ["routeFrom", "routeTo"] as const)
        if (r[f] === null)
          ctx.addIssue({ code: "custom", path: [f], message: "A transfer names both places" });
    if ((r.routeFrom === null) !== (r.routeTo === null))
      ctx.addIssue({
        code: "custom",
        path: ["routeTo"],
        message: "Give both route ends or neither",
      });
    const types = r.charges.map((c) => c.type);
    if (new Set(types).size !== types.length)
      ctx.addIssue({ code: "custom", path: ["charges"], message: "List each charge type once" });
  });
export type TransportRateInput = z.infer<typeof transportRateInputSchema>;
export const createTransportRateRequestSchema = transportRateInputSchema;

/** A revision is a whole new rate (every field) plus the version of the row it replaces. */
export const reviseTransportRateRequestSchema = z.strictObject({
  expectedVersion,
  reason,
  rate: transportRateInputSchema,
});
export type ReviseTransportRateRequest = z.infer<typeof reviseTransportRateRequestSchema>;

export const retireTransportRateRequestSchema = z.strictObject({ expectedVersion, reason });

export const transportRateSchema = z.strictObject({
  id: idSchema,
  vehicleId: idSchema,
  basis: transportRateBasisSchema,
  name: z.string().min(1),
  routeFrom: z.string().nullable(),
  routeTo: z.string().nullable(),
  validFrom: calendarDateSchema,
  validTo: calendarDateSchema,
  days: weekdaysSchema,
  currency: currencyCodeSchema,
  amountMinor: amount,
  includedKm: z.number().int().nullable(),
  extraKmMinor: amount.nullable(),
  minKmPerDay: z.number().int().nullable(),
  /** In the order they were entered. */
  charges: z.array(transportChargeSchema),
  taxInclusive: z.boolean(),
  status: transportRateStatusSchema,
  supersedesId: idSchema.nullable(),
  supersededById: idSchema.nullable(),
  endReason: z.string().nullable(),
  createdBy: employeeRef,
  version: z.number().int().min(1),
  createdAt: instantSchema,
});
export type TransportRate = z.infer<typeof transportRateSchema>;

export const transportRateListQuerySchema = z.strictObject({
  basis: transportRateBasisSchema.optional(),
  /** Only rates that apply on this date (inside the range and on its weekday). */
  appliesOn: calendarDateSchema.optional(),
  /** Default ACTIVE only; "all" adds SUPERSEDED and RETIRED rows. */
  status: z.enum(["active", "all"]).default("active"),
});
export type TransportRateListQuery = z.infer<typeof transportRateListQuerySchema>;

/** Ordered by basis (as listed in TRANSPORT_RATE_BASES), name, validFrom, first day; no paging. */
export const transportRateListResultSchema = z.strictObject({
  items: z.array(transportRateSchema),
});
/** The whole revision chain a rate belongs to, oldest first. */
export const transportRateHistorySchema = z.strictObject({
  items: z.array(transportRateSchema).min(1),
});

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * The overlap key of a rate within its vehicle: the basis alone for PER_DAY and PER_KM, plus the
 * route (direction matters) for PER_TRANSFER, plus the package name for PACKAGE. Case and repeated
 * spaces are ignored.
 */
export function transportRateKey(r: {
  basis: TransportRateBasis;
  name: string;
  routeFrom: string | null;
  routeTo: string | null;
}): string {
  if (r.basis === "PER_TRANSFER")
    return `PER_TRANSFER|${norm(r.routeFrom ?? "")}|${norm(r.routeTo ?? "")}`;
  if (r.basis === "PACKAGE") return `PACKAGE|${norm(r.name)}`;
  return r.basis;
}

type ConflictInput = Parameters<typeof transportRateKey>[0] & {
  validFrom: string;
  validTo: string;
  days: readonly number[];
};

/** True when two rates of one vehicle share a key and both apply on some date. */
export function transportRatesConflict(a: ConflictInput, b: ConflictInput): boolean {
  return transportRateKey(a) === transportRateKey(b) && ratesConflict(a, b);
}

// ---- Availability -------------------------------------------------------------------------

export const VEHICLE_AVAILABILITY_STATUSES = ["AVAILABLE", "ON_REQUEST", "UNAVAILABLE"] as const;
export const vehicleAvailabilityStatusSchema = z.enum(VEHICLE_AVAILABILITY_STATUSES);
export type VehicleAvailabilityStatus = z.infer<typeof vehicleAvailabilityStatusSchema>;

export const createVehicleAvailabilityRequestSchema = z
  .strictObject({
    dateFrom: calendarDateSchema,
    dateTo: calendarDateSchema,
    status: vehicleAvailabilityStatusSchema,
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
export type CreateVehicleAvailabilityRequest = z.infer<
  typeof createVehicleAvailabilityRequestSchema
>;

export const vehicleAvailabilityPeriodSchema = z.strictObject({
  id: idSchema,
  vehicleId: idSchema,
  dateFrom: calendarDateSchema,
  dateTo: calendarDateSchema,
  status: vehicleAvailabilityStatusSchema,
  note: z.string().nullable(),
  createdBy: employeeRef,
  createdAt: instantSchema,
});
export type VehicleAvailabilityPeriod = z.infer<typeof vehicleAvailabilityPeriodSchema>;

/** Same query as hotel availability (`from`, `to`, at most 366 days); periods that touch it. */
export { availabilityQuerySchema as vehicleAvailabilityQuerySchema } from "./hotel-rates.js";
export const vehicleAvailabilityListResultSchema = z.strictObject({
  items: z.array(vehicleAvailabilityPeriodSchema),
});

/** The newest period (by createdAt) covering the date; AVAILABLE when none does. */
export function vehicleAvailabilityOn(
  periods: readonly {
    dateFrom: string;
    dateTo: string;
    status: VehicleAvailabilityStatus;
    createdAt: string;
  }[],
  date: string,
): VehicleAvailabilityStatus {
  let best: (typeof periods)[number] | undefined;
  for (const p of periods) {
    if (p.dateFrom > date || p.dateTo < date) continue;
    if (best === undefined || p.createdAt > best.createdAt) best = p;
  }
  return best?.status ?? "AVAILABLE";
}

// ---- Forbidden keys -------------------------------------------------------------------------

/** Keys that must never appear in a vehicle, vendor or availability response. */
export const TRANSPORT_COMMERCIAL_KEY =
  /rate|minor|amount|paise|price|cost|margin|charge|taxInclusive|(included|extra|min)Km/i;

// ---- Routes ---------------------------------------------------------------------------------

/** Routes whose service also requires `sensitive.transport_costs`. */
export const TRANSPORT_RATES_SENSITIVE_ROUTES: readonly string[] = Object.freeze([
  "GET /transport/vehicles/:id/rates",
  "POST /transport/vehicles/:id/rates",
  "GET /transport-rates/:id/history",
  "POST /transport-rates/:id/revise",
  "POST /transport-rates/:id/retire",
]);

export const TRANSPORT_RATES_ROUTES: readonly CrmRoute[] = Object.freeze([
  { method: "GET", path: "/transport/vehicles/:id/availability", permission: "transport.view" },
  { method: "POST", path: "/transport/vehicles/:id/availability", permission: "transport.edit" },
  { method: "POST", path: "/transport-availability/:id/remove", permission: "transport.edit" },
  { method: "GET", path: "/transport/vehicles/:id/rates", permission: "transport.view" },
  { method: "POST", path: "/transport/vehicles/:id/rates", permission: "transport.edit" },
  { method: "GET", path: "/transport-rates/:id/history", permission: "transport.view" },
  { method: "POST", path: "/transport-rates/:id/revise", permission: "transport.edit" },
  { method: "POST", path: "/transport-rates/:id/retire", permission: "transport.edit" },
]);
