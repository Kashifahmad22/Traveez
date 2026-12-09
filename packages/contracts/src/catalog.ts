/**
 * ENG-1: hotel and vehicle catalogue, and the cost-free selection projection (D-074). Orchestrator-owned.
 *
 * Management (record scope of the module key; out-of-scope, foreign and missing ids → identical 404):
 *   GET  /hotels                        [hotels.view]      → pageResult(hotelSummarySchema)
 *   POST /hotels                        [hotels.create]    → hotelDetailSchema (201)
 *   GET  /hotels/:id                    [hotels.view]      → hotelDetailSchema
 *   PATCH /hotels/:id                   [hotels.edit]      → hotelDetailSchema
 *   POST /hotels/:id/archive | /restore [hotels.delete]    → hotelDetailSchema
 *   …and the same six under /transport/vehicles with transport.* keys and the vehicle schemas.
 *
 * A hotel links to a HOTEL-category supplier, a vehicle to a TRANSPORT-category supplier (D-027), of
 * the same organisation, not archived, and visible to the caller under the module's view scope.
 * Anything else → 400 field error `supplier_not_available` on `supplierId` (one code for every reason,
 * so nothing is disclosed).
 *
 * Selection (EMPLOYEE_ACCESS §4.6), organisation-wide, for people building itineraries:
 *   GET /catalog/selection/hotels       [itineraries.create] → pageResult(hotelSelectionSchema)
 *   GET /catalog/selection/hotels/:id   [itineraries.create] → hotelSelectionSchema
 *   GET /catalog/selection/vehicles     [itineraries.create] → pageResult(vehicleSelectionSchema)
 *   GET /catalog/selection/vehicles/:id [itineraries.create] → vehicleSelectionSchema
 * Only active records whose supplier is active; anything else is the standard 404. The projection is a
 * separate, fixed schema: no supplier identity, contacts, internal notes, registration numbers, rates,
 * costs, margins, tax or payment data. The guard takes one key, so `itineraries.create` stands for the
 * documented "create or edit" (D-074).
 */
import { z } from "zod";
import { idSchema, instantSchema, pageQuerySchema, pageResultSchema } from "./common.js";
import { HOTEL_CATEGORIES, MEAL_PLANS, type CrmRoute } from "./crm.js";
import { phoneE164Schema, phoneInputSchema } from "./customers.js";
import { stateCodeSchema } from "./pricing.js";

// ---- Shared ------------------------------------------------------------------------------

export const CATALOG_ALLOWED_ACTIONS = ["edit", "archive", "restore"] as const;
export const CATALOG_BUSINESS_RULE_CODES = [
  "already_archived",
  "not_archived",
  "record_archived",
  "supplier_archived",
] as const;
/** Validation code on `supplierId` when the supplier cannot be linked (any reason). */
export const SUPPLIER_NOT_AVAILABLE = "supplier_not_available";

const name = z.string().trim().min(1).max(200);
const city = z.string().trim().min(1).max(100);
const country = z.string().regex(/^[A-Z]{2}$/, { error: "Use a 2-letter country code, e.g. IN" });
const text = (max: number) => z.string().trim().min(1).max(max);
const time = z
  .string()
  .regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, { error: "Use HH:MM, e.g. 14:00" });
const reason = z.string().trim().min(5).max(500);
const expectedVersion = z.number().int().min(1);
const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const supplierRef = z.strictObject({
  id: idSchema,
  name: z.string().min(1),
  archived: z.boolean(),
});
const employeeRef = z.strictObject({ employeeId: idSchema, name: z.string().min(1) });
const archiveFlag = z
  .enum(["true", "false"])
  .default("false")
  .transform((v) => v === "true");

export const archiveCatalogRequestSchema = z.strictObject({ reason });
export const restoreCatalogRequestSchema = z.strictObject({ reason });

const nothingToUpdate = (r: Record<string, unknown>) =>
  Object.keys(r).some((k) => k !== "expectedVersion");

// ---- Hotels -------------------------------------------------------------------------------

export const hotelCategorySchema = z.enum(HOTEL_CATEGORIES);
export const mealPlanSchema = z.enum(MEAL_PLANS);
export const MAX_AMENITIES = 30;
const amenities = z.array(text(60)).max(MAX_AMENITIES);
const mealPlans = z.array(mealPlanSchema).max(MEAL_PLANS.length);

export const createHotelRequestSchema = z.strictObject({
  supplierId: idSchema,
  name,
  starCategory: hotelCategorySchema.optional(),
  addressLine: text(300).optional(),
  city,
  stateCode: stateCodeSchema.optional(),
  country: country.default("IN"),
  contactPhone: phoneInputSchema.optional(),
  contactEmail: email.optional(),
  checkInTime: time.optional(),
  checkOutTime: time.optional(),
  /** Customer-facing description, shown in selection and later on itineraries. */
  description: text(4000).optional(),
  amenities: amenities.default([]),
  mealPlans: mealPlans.default([]),
  /** Management only; never part of selection. */
  internalNotes: text(2000).optional(),
});
export type CreateHotelRequest = z.infer<typeof createHotelRequestSchema>;

export const updateHotelRequestSchema = z
  .strictObject({
    expectedVersion,
    supplierId: idSchema.optional(),
    name: name.optional(),
    starCategory: hotelCategorySchema.nullable().optional(),
    addressLine: text(300).nullable().optional(),
    city: city.optional(),
    stateCode: stateCodeSchema.nullable().optional(),
    country: country.optional(),
    contactPhone: phoneInputSchema.nullable().optional(),
    contactEmail: email.nullable().optional(),
    checkInTime: time.nullable().optional(),
    checkOutTime: time.nullable().optional(),
    description: text(4000).nullable().optional(),
    amenities: amenities.optional(),
    mealPlans: mealPlans.optional(),
    internalNotes: text(2000).nullable().optional(),
  })
  .refine(nothingToUpdate, { error: "Nothing to update" });
export type UpdateHotelRequest = z.infer<typeof updateHotelRequestSchema>;

export const hotelSummarySchema = z.strictObject({
  id: idSchema,
  name: z.string().min(1),
  supplier: supplierRef,
  starCategory: hotelCategorySchema.nullable(),
  city: z.string(),
  stateCode: z.string().nullable(),
  archived: z.boolean(),
  updatedAt: instantSchema,
});
export type HotelSummary = z.infer<typeof hotelSummarySchema>;

export const hotelDetailSchema = hotelSummarySchema.extend({
  addressLine: z.string().nullable(),
  country: z.string(),
  contactPhoneE164: phoneE164Schema.nullable(),
  contactEmail: z.string().nullable(),
  checkInTime: z.string().nullable(),
  checkOutTime: z.string().nullable(),
  description: z.string().nullable(),
  amenities: z.array(z.string()),
  mealPlans: z.array(mealPlanSchema),
  internalNotes: z.string().nullable(),
  owner: employeeRef,
  departmentId: idSchema.nullable(),
  createdAt: instantSchema,
  version: z.number().int().min(1),
  allowedActions: z.array(z.enum(CATALOG_ALLOWED_ACTIONS)),
});
export type HotelDetail = z.infer<typeof hotelDetailSchema>;

export const hotelListQuerySchema = pageQuerySchema.extend({
  q: z.string().trim().min(1).max(100).optional(),
  city: city.optional(),
  starCategory: hotelCategorySchema.optional(),
  supplierId: idSchema.optional(),
  includeArchived: archiveFlag,
  sort: z.enum(["name", "-updatedAt"]).default("name"),
});
export type HotelListQuery = z.infer<typeof hotelListQuerySchema>;

// ---- Vehicles ------------------------------------------------------------------------------

export const VEHICLE_TYPES = [
  "SEDAN",
  "SUV",
  "MUV",
  "TEMPO_TRAVELLER",
  "MINI_BUS",
  "BUS",
  "OTHER",
] as const;
export const vehicleTypeSchema = z.enum(VEHICLE_TYPES);
export const MAX_VEHICLE_SEATS = 60;
export const MAX_OPERATING_CITIES = 20;
const seats = z.number().int().min(1).max(MAX_VEHICLE_SEATS);
const luggage = z.number().int().min(0).max(50);
const operatingCities = z.array(city).max(MAX_OPERATING_CITIES);

export const createVehicleRequestSchema = z.strictObject({
  supplierId: idSchema,
  /** E.g. "Toyota Innova Crysta". */
  name,
  vehicleType: vehicleTypeSchema,
  seats,
  luggageCapacity: luggage.optional(),
  airConditioned: z.boolean().default(true),
  baseCity: city,
  operatingCities: operatingCities.default([]),
  /** Management only (operational); never part of selection. */
  registrationNumber: text(20).optional(),
  description: text(2000).optional(),
  internalNotes: text(2000).optional(),
});
export type CreateVehicleRequest = z.infer<typeof createVehicleRequestSchema>;

export const updateVehicleRequestSchema = z
  .strictObject({
    expectedVersion,
    supplierId: idSchema.optional(),
    name: name.optional(),
    vehicleType: vehicleTypeSchema.optional(),
    seats: seats.optional(),
    luggageCapacity: luggage.nullable().optional(),
    airConditioned: z.boolean().optional(),
    baseCity: city.optional(),
    operatingCities: operatingCities.optional(),
    registrationNumber: text(20).nullable().optional(),
    description: text(2000).nullable().optional(),
    internalNotes: text(2000).nullable().optional(),
  })
  .refine(nothingToUpdate, { error: "Nothing to update" });
export type UpdateVehicleRequest = z.infer<typeof updateVehicleRequestSchema>;

export const vehicleSummarySchema = z.strictObject({
  id: idSchema,
  name: z.string().min(1),
  supplier: supplierRef,
  vehicleType: vehicleTypeSchema,
  seats,
  baseCity: z.string(),
  archived: z.boolean(),
  updatedAt: instantSchema,
});
export type VehicleSummary = z.infer<typeof vehicleSummarySchema>;

export const vehicleDetailSchema = vehicleSummarySchema.extend({
  luggageCapacity: z.number().int().nullable(),
  airConditioned: z.boolean(),
  operatingCities: z.array(z.string()),
  registrationNumber: z.string().nullable(),
  description: z.string().nullable(),
  internalNotes: z.string().nullable(),
  owner: employeeRef,
  departmentId: idSchema.nullable(),
  createdAt: instantSchema,
  version: z.number().int().min(1),
  allowedActions: z.array(z.enum(CATALOG_ALLOWED_ACTIONS)),
});
export type VehicleDetail = z.infer<typeof vehicleDetailSchema>;

export const vehicleListQuerySchema = pageQuerySchema.extend({
  q: z.string().trim().min(1).max(100).optional(),
  city: city.optional(),
  vehicleType: vehicleTypeSchema.optional(),
  minSeats: z.coerce.number().int().min(1).max(MAX_VEHICLE_SEATS).optional(),
  supplierId: idSchema.optional(),
  includeArchived: archiveFlag,
  sort: z.enum(["name", "-updatedAt"]).default("name"),
});
export type VehicleListQuery = z.infer<typeof vehicleListQuerySchema>;

// ---- Selection (cost-free, §4.6) ----------------------------------------------------------

/** The only hotel fields a person building an itinerary receives. */
export const hotelSelectionSchema = z.strictObject({
  id: idSchema,
  name: z.string().min(1),
  starCategory: hotelCategorySchema.nullable(),
  addressLine: z.string().nullable(),
  city: z.string(),
  stateCode: z.string().nullable(),
  country: z.string(),
  checkInTime: z.string().nullable(),
  checkOutTime: z.string().nullable(),
  description: z.string().nullable(),
  amenities: z.array(z.string()),
  mealPlans: z.array(mealPlanSchema),
});
export type HotelSelection = z.infer<typeof hotelSelectionSchema>;

/** The only vehicle fields a person building an itinerary receives. */
export const vehicleSelectionSchema = z.strictObject({
  id: idSchema,
  name: z.string().min(1),
  vehicleType: vehicleTypeSchema,
  seats,
  luggageCapacity: z.number().int().nullable(),
  airConditioned: z.boolean(),
  baseCity: z.string(),
  operatingCities: z.array(z.string()),
  description: z.string().nullable(),
});
export type VehicleSelection = z.infer<typeof vehicleSelectionSchema>;

export const hotelSelectionQuerySchema = pageQuerySchema.extend({
  q: z.string().trim().min(1).max(100).optional(),
  city: city.optional(),
  starCategory: hotelCategorySchema.optional(),
});
export const vehicleSelectionQuerySchema = pageQuerySchema.extend({
  q: z.string().trim().min(1).max(100).optional(),
  city: city.optional(),
  vehicleType: vehicleTypeSchema.optional(),
  minSeats: z.coerce.number().int().min(1).max(MAX_VEHICLE_SEATS).optional(),
});

/** Keys that must never appear anywhere in a selection response (checked by tests). */
export const SELECTION_FORBIDDEN_KEY =
  /supplier|contact|phone|email|note|registration|gst|tax|cost|rate|price|margin|markup|profit|commission|payment|bank|owner|department|version|allowed/i;

// ---- Routes ---------------------------------------------------------------------------------

function managementRoutes(base: string, module: "hotels" | "transport"): CrmRoute[] {
  return [
    { method: "GET", path: base, permission: `${module}.view` },
    { method: "POST", path: base, permission: `${module}.create` },
    { method: "GET", path: `${base}/:id`, permission: `${module}.view` },
    { method: "PATCH", path: `${base}/:id`, permission: `${module}.edit` },
    { method: "POST", path: `${base}/:id/archive`, permission: `${module}.delete` },
    { method: "POST", path: `${base}/:id/restore`, permission: `${module}.delete` },
  ];
}

export const CATALOG_ROUTES: readonly CrmRoute[] = Object.freeze([
  ...managementRoutes("/hotels", "hotels"),
  ...managementRoutes("/transport/vehicles", "transport"),
  { method: "GET", path: "/catalog/selection/hotels", permission: "itineraries.create" },
  { method: "GET", path: "/catalog/selection/hotels/:id", permission: "itineraries.create" },
  { method: "GET", path: "/catalog/selection/vehicles", permission: "itineraries.create" },
  { method: "GET", path: "/catalog/selection/vehicles/:id", permission: "itineraries.create" },
]);

// ---- List results -----------------------------------------------------------------------------

export const hotelListResultSchema = pageResultSchema(hotelSummarySchema);
export const vehicleListResultSchema = pageResultSchema(vehicleSummarySchema);
export const hotelSelectionListResultSchema = pageResultSchema(hotelSelectionSchema);
export const vehicleSelectionListResultSchema = pageResultSchema(vehicleSelectionSchema);
