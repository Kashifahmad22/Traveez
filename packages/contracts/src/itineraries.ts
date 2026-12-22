/**
 * ENG-2: enquiry-linked itinerary builder (D-024, D-075). Orchestrator-owned.
 *
 *   GET   /itineraries?enquiryId=…        [itineraries.view]   → itinerarySummarySchema[] (all options of one enquiry)
 *   POST  /itineraries                    [itineraries.create] → itineraryDetailSchema (201)
 *   GET   /itineraries/:id                [itineraries.view]   → itineraryDetailSchema
 *   PATCH /itineraries/:id                [itineraries.edit]   → itineraryDetailSchema (header fields)
 *   PUT   /itineraries/:id/days           [itineraries.edit]   → itineraryDetailSchema (whole day plan)
 *   POST  /itineraries/:id/duplicate      [itineraries.create] → itineraryDetailSchema (201, new option)
 *   POST  /itineraries/:id/archive        [itineraries.delete] → itineraryDetailSchema
 *   POST  /itineraries/:id/restore        [itineraries.delete] → itineraryDetailSchema
 *
 * Access: an itinerary is a scoped record (owner = creator, department = creator's primary department,
 * `assigned` via ResourceAssignment(ITINERARY)), checked with the route's `itineraries.*` key. In
 * addition the caller must see the parent enquiry under `enquiries.view`. Missing, foreign-org and
 * out-of-scope itineraries or enquiries → identical 404.
 *
 * Alternatives: every itinerary belongs to one enquiry and gets the next `optionNo` (1, 2, 3 … never
 * reused, shown as "Option A", "Option B" …). Each option is its own row with its own days and version;
 * writing one never touches another. A later quotation references one itinerary (D-024).
 *
 * Rules:
 * - Creating, duplicating, editing or restoring when the enquiry (or its customer) is archived → 422
 *   `enquiry_archived`. Editing an archived itinerary → 422 `record_archived`.
 * - PATCH, PUT days, archive and restore carry `expectedVersion`; a stale one → 409.
 * - A hotel or vehicle that is not already in this itinerary's current plan must be selectable (ENG-1
 *   selection: active, supplier active, same organisation) → else 400 field error
 *   `catalog_item_not_available` at its item path. Items kept from the current plan may stay even if
 *   their record was archived since (shown with `available: false`). Duplicating copies only available
 *   items' references; an unavailable one makes the duplicate fail with 422 `contains_unavailable_items`.
 * - Responses are cost-free: hotels and vehicles appear only as their selection projection subset; no
 *   supplier, cost, rate, margin, tax or payment keys (ITINERARY_FORBIDDEN_KEY, checked by tests).
 * - No prices, quotation, versions/snapshots or PDF here. Templates: `itinerary-templates.ts` (ENG-3);
 *   `templateId` on create starts an option from one.
 */
import { z } from "zod";
import { calendarDateSchema, idSchema, instantSchema } from "./common.js";
import { hotelCategorySchema, mealPlanSchema, vehicleTypeSchema } from "./catalog.js";
import type { CrmRoute } from "./crm.js";
import { employeeRefSchema } from "./customers.js";

export const MAX_ITINERARY_DAYS = 60;
export const MAX_DAY_ITEMS = 20;
export const MAX_ITINERARY_LIST_LINES = 30;
export const MAX_ITINERARY_DESTINATIONS = 10;

export const ITINERARY_STATUSES = ["DRAFT"] as const;
export const ITINERARY_ITEM_KINDS = ["HOTEL_STAY", "VEHICLE", "ACTIVITY", "NOTE"] as const;
export const ITINERARY_ALLOWED_ACTIONS = ["edit", "duplicate", "archive", "restore"] as const;
export const ITINERARY_BUSINESS_RULE_CODES = [
  "enquiry_archived",
  "record_archived",
  "already_archived",
  "not_archived",
  "contains_unavailable_items",
  // ENG-3 (D-089): create with a missing, foreign or archived templateId
  "template_not_available",
] as const;
export const CATALOG_ITEM_NOT_AVAILABLE = "catalog_item_not_available";

const text = (max: number) => z.string().trim().min(1).max(max);
const longText = z.string().trim().min(1).max(4000);
const lines = z.array(text(300)).max(MAX_ITINERARY_LIST_LINES);
const destinations = z
  .array(text(100))
  .min(1)
  .max(MAX_ITINERARY_DESTINATIONS)
  .refine((a) => new Set(a.map((d) => d.toLowerCase())).size === a.length, {
    error: "Listed twice",
  });
/** Field rules shared with ENG-3 templates. */
export const itineraryFieldSchemas = { text, longText, lines, destinations };
const expectedVersion = z.number().int().min(1);
const reason = z.string().trim().min(5).max(500);

/** 1 → "A", 26 → "Z", 27 → "AA". */
export function optionLetter(optionNo: number): string {
  let n = optionNo;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

const DAY_MS = 86_400_000;
function checkDates(
  r: {
    travelStart?: string | null | undefined;
    travelEnd?: string | null | undefined;
    nights?: number | null | undefined;
  },
  ctx: z.RefinementCtx,
): void {
  if (r.travelStart == null || r.travelEnd == null) return;
  const diff = (Date.parse(r.travelEnd) - Date.parse(r.travelStart)) / DAY_MS;
  if (diff < 0)
    ctx.addIssue({ code: "custom", path: ["travelEnd"], message: "Ends before it starts" });
  else if (r.nights != null && diff !== r.nights)
    ctx.addIssue({ code: "custom", path: ["nights"], message: "Does not match the dates" });
}

// ---- Day plan (request) ------------------------------------------------------------------------

export const hotelStayItemInputSchema = z.strictObject({
  kind: z.literal("HOTEL_STAY"),
  hotelId: idSchema,
  nights: z.number().int().min(1).max(MAX_ITINERARY_DAYS),
  rooms: z.number().int().min(1).max(50),
  mealPlan: mealPlanSchema.optional(),
  roomDescription: text(200).optional(),
});
export const vehicleItemInputSchema = z.strictObject({
  kind: z.literal("VEHICLE"),
  vehicleId: idSchema,
  description: text(500).optional(),
});
export const activityItemInputSchema = z.strictObject({
  kind: z.literal("ACTIVITY"),
  title: text(200),
  description: longText.optional(),
});
export const noteItemInputSchema = z.strictObject({
  kind: z.literal("NOTE"),
  description: longText,
});
export const itineraryItemInputSchema = z.discriminatedUnion("kind", [
  hotelStayItemInputSchema,
  vehicleItemInputSchema,
  activityItemInputSchema,
  noteItemInputSchema,
]);

/** Days in order: dayNo is the array position + 1, items keep their array order. */
export const itineraryDayInputSchema = z.strictObject({
  title: text(200),
  description: longText.optional(),
  overnightCity: text(100).optional(),
  items: z.array(itineraryItemInputSchema).max(MAX_DAY_ITEMS).default([]),
});

export const replaceItineraryDaysRequestSchema = z.strictObject({
  expectedVersion,
  days: z.array(itineraryDayInputSchema).max(MAX_ITINERARY_DAYS),
});

// ---- Header (request) ---------------------------------------------------------------------------

export const createItineraryRequestSchema = z
  .strictObject({
    enquiryId: idSchema,
    title: text(200),
    destinations,
    travelStart: calendarDateSchema.optional(),
    travelEnd: calendarDateSchema.optional(),
    nights: z
      .number()
      .int()
      .min(0)
      .max(MAX_ITINERARY_DAYS - 1),
    adults: z.number().int().min(1).max(50),
    childAges: z.array(z.number().int().min(0).max(17)).max(50).default([]),
    infants: z.number().int().min(0).max(50).default(0),
    summary: longText.optional(),
    inclusions: lines.default([]),
    exclusions: lines.default([]),
    /**
     * ENG-3 (D-089): start from an active template of the organisation. Its days, and its summary,
     * inclusions and exclusions where these are not given, are copied; a missing, foreign or
     * archived template → 422 `template_not_available`; an unavailable hotel or vehicle in it →
     * 422 `contains_unavailable_items`.
     */
    templateId: idSchema.optional(),
  })
  .superRefine(checkDates);

export const updateItineraryRequestSchema = z
  .strictObject({
    expectedVersion,
    title: text(200).optional(),
    destinations: destinations.optional(),
    travelStart: calendarDateSchema.nullable().optional(),
    travelEnd: calendarDateSchema.nullable().optional(),
    nights: z
      .number()
      .int()
      .min(0)
      .max(MAX_ITINERARY_DAYS - 1)
      .optional(),
    adults: z.number().int().min(1).max(50).optional(),
    childAges: z.array(z.number().int().min(0).max(17)).max(50).optional(),
    infants: z.number().int().min(0).max(50).optional(),
    summary: longText.nullable().optional(),
    inclusions: lines.optional(),
    exclusions: lines.optional(),
  })
  .superRefine(checkDates);

export const duplicateItineraryRequestSchema = z.strictObject({
  title: text(200).optional(),
});
export const archiveItineraryRequestSchema = z.strictObject({ expectedVersion, reason });
export const restoreItineraryRequestSchema = z.strictObject({ expectedVersion, reason });

export const itineraryListQuerySchema = z.strictObject({
  enquiryId: idSchema,
  includeArchived: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
});

// ---- Views ---------------------------------------------------------------------------------------

/** The cost-free subset of the ENG-1 selection projection an itinerary shows for its picks. */
export const itineraryHotelRefSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  city: z.string(),
  starCategory: hotelCategorySchema.nullable(),
  available: z.boolean(),
});
export const itineraryVehicleRefSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  vehicleType: vehicleTypeSchema,
  seats: z.number().int(),
  available: z.boolean(),
});

export const itineraryItemSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("HOTEL_STAY"),
    id: idSchema,
    hotel: itineraryHotelRefSchema,
    nights: z.number().int(),
    rooms: z.number().int(),
    mealPlan: mealPlanSchema.nullable(),
    roomDescription: z.string().nullable(),
  }),
  z.strictObject({
    kind: z.literal("VEHICLE"),
    id: idSchema,
    vehicle: itineraryVehicleRefSchema,
    description: z.string().nullable(),
  }),
  z.strictObject({
    kind: z.literal("ACTIVITY"),
    id: idSchema,
    title: z.string(),
    description: z.string().nullable(),
  }),
  z.strictObject({ kind: z.literal("NOTE"), id: idSchema, description: z.string() }),
]);
export type ItineraryItem = z.infer<typeof itineraryItemSchema>;

export const itineraryDaySchema = z.strictObject({
  id: idSchema,
  dayNo: z.number().int().min(1),
  date: calendarDateSchema.nullable(),
  title: z.string(),
  description: z.string().nullable(),
  overnightCity: z.string().nullable(),
  items: z.array(itineraryItemSchema),
});
export type ItineraryDay = z.infer<typeof itineraryDaySchema>;

export const itinerarySummarySchema = z.strictObject({
  id: idSchema,
  enquiryId: idSchema,
  optionNo: z.number().int().min(1),
  title: z.string(),
  status: z.enum(ITINERARY_STATUSES),
  destinations: z.array(z.string()),
  travelStart: calendarDateSchema.nullable(),
  travelEnd: calendarDateSchema.nullable(),
  nights: z.number().int(),
  dayCount: z.number().int(),
  archived: z.boolean(),
  updatedAt: instantSchema,
});
export type ItinerarySummary = z.infer<typeof itinerarySummarySchema>;

export const itineraryDetailSchema = itinerarySummarySchema.extend({
  adults: z.number().int(),
  childAges: z.array(z.number().int()),
  infants: z.number().int(),
  summary: z.string().nullable(),
  inclusions: z.array(z.string()),
  exclusions: z.array(z.string()),
  days: z.array(itineraryDaySchema),
  owner: employeeRefSchema,
  createdAt: instantSchema,
  version: z.number().int().min(1),
  allowedActions: z.array(z.enum(ITINERARY_ALLOWED_ACTIONS)),
});
export type ItineraryDetail = z.infer<typeof itineraryDetailSchema>;

export const itineraryListResultSchema = z.strictObject({
  items: z.array(itinerarySummarySchema),
});

/** Keys that must never appear in an itinerary response (checked by tests). */
export const ITINERARY_FORBIDDEN_KEY =
  /supplier|contact|phone|email|registration|gst|tax|cost|rate|price|margin|markup|profit|commission|payment|bank|internal/i;

// ---- Routes ----------------------------------------------------------------------------------------

export const ITINERARY_ROUTES: readonly CrmRoute[] = Object.freeze([
  { method: "GET", path: "/itineraries", permission: "itineraries.view" },
  { method: "POST", path: "/itineraries", permission: "itineraries.create" },
  { method: "GET", path: "/itineraries/:id", permission: "itineraries.view" },
  { method: "PATCH", path: "/itineraries/:id", permission: "itineraries.edit" },
  { method: "PUT", path: "/itineraries/:id/days", permission: "itineraries.edit" },
  { method: "POST", path: "/itineraries/:id/duplicate", permission: "itineraries.create" },
  { method: "POST", path: "/itineraries/:id/archive", permission: "itineraries.delete" },
  { method: "POST", path: "/itineraries/:id/restore", permission: "itineraries.delete" },
]);
