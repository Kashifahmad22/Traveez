/**
 * ENG-3: itinerary templates (D-089). Orchestrator-owned.
 *
 *   GET   /itinerary-templates?q&includeArchived&page  [itineraries.view]   → itineraryTemplateListResultSchema
 *   GET   /itinerary-templates/:id                     [itineraries.view]   → itineraryTemplateDetailSchema
 *   POST  /itinerary-templates                         [itineraries.create] → detail (201), from an option
 *   PATCH /itinerary-templates/:id                     [itineraries.edit]   → detail (header fields)
 *   PUT   /itinerary-templates/:id/days                [itineraries.edit]   → detail (whole day plan)
 *   POST  /itinerary-templates/:id/archive             [itineraries.delete] → detail
 *   POST  /itinerary-templates/:id/restore             [itineraries.delete] → detail
 * Using one: `POST /itineraries` with `templateId` (itineraries.ts).
 *
 * A template is a reusable trip without dates, travellers or prices: name, description, tags,
 * destinations, nights, summary, inclusions, exclusions and the day plan (the same day and item input
 * as an itinerary). It is created from an itinerary option the caller can see (`itineraries.view`
 * record scope and the enquiry under `enquiries.view`; otherwise 404), copying the option's
 * destinations, nights, summary, inclusions, exclusions and days; hotels and vehicles keep their
 * references. Unavailable items of the option → 422 `contains_unavailable_items`; an archived option →
 * 422 `record_archived`.
 *
 * Access: templates are shared organisation reference data. Every holder of `itineraries.view` lists,
 * reads and uses the organisation's templates (no record scope; foreign or missing id → 404).
 * Changing one (PATCH, PUT days with `itineraries.edit`; archive, restore with `itineraries.delete`)
 * needs to be its creator or to hold that key at scope `all` (the owner always does); otherwise 403
 * naming the key. `allowedActions` says which of edit / archive / restore the caller may use.
 *
 * Rules: names are unique among the organisation's active templates, ignoring case and repeated
 * spaces → 422 `duplicate_name`; editing an archived template → 422 `record_archived`; archive or
 * restore twice → 422 `already_archived` / `not_archived`; a hotel or vehicle new to the day plan
 * must be selectable (400 `catalog_item_not_available` at its path, as for itineraries). Writes carry
 * `expectedVersion` (409 when stale) and are audited in the same transaction. Responses are cost-free
 * (ITINERARY_FORBIDDEN_KEY) and hotels and vehicles appear only as their selection projection.
 */
import { z } from "zod";
import { idSchema, instantSchema, pageQuerySchema, pageResultSchema } from "./common.js";
import type { CrmRoute } from "./crm.js";
import { employeeRefSchema } from "./customers.js";
import { mealPlanSchema } from "./catalog.js";
import {
  itineraryDayInputSchema,
  itineraryFieldSchemas,
  itineraryHotelRefSchema,
  itineraryVehicleRefSchema,
  MAX_ITINERARY_DAYS,
} from "./itineraries.js";

export const ITINERARY_TEMPLATES_BUSINESS_RULE_CODES = [
  "duplicate_name",
  "record_archived",
  "already_archived",
  "not_archived",
  "contains_unavailable_items",
  "template_not_available",
] as const;
export const ITINERARY_TEMPLATE_ALLOWED_ACTIONS = ["edit", "archive", "restore"] as const;
export const MAX_TEMPLATE_TAGS = 10;

const { text, longText, lines, destinations } = itineraryFieldSchemas;
const expectedVersion = z.number().int().min(1);
const reason = z.string().trim().min(5).max(500);
const name = text(120);
const tags = z
  .array(text(40))
  .max(MAX_TEMPLATE_TAGS)
  .refine((a) => new Set(a.map((t) => t.toLowerCase())).size === a.length, {
    error: "Listed twice",
  });
const nights = z
  .number()
  .int()
  .min(0)
  .max(MAX_ITINERARY_DAYS - 1);

// ---- Requests --------------------------------------------------------------------------------

export const createItineraryTemplateRequestSchema = z.strictObject({
  name,
  description: longText.optional(),
  tags: tags.default([]),
  /** The itinerary option whose plan becomes the template. */
  sourceItineraryId: idSchema,
});
export type CreateItineraryTemplateRequest = z.infer<typeof createItineraryTemplateRequestSchema>;

export const updateItineraryTemplateRequestSchema = z
  .strictObject({
    expectedVersion,
    name: name.optional(),
    description: longText.nullable().optional(),
    tags: tags.optional(),
    destinations: destinations.optional(),
    nights: nights.optional(),
    summary: longText.nullable().optional(),
    inclusions: lines.optional(),
    exclusions: lines.optional(),
  })
  .refine((r) => Object.keys(r).some((k) => k !== "expectedVersion"), {
    error: "Nothing to update",
  });
export type UpdateItineraryTemplateRequest = z.infer<typeof updateItineraryTemplateRequestSchema>;

export const replaceItineraryTemplateDaysRequestSchema = z.strictObject({
  expectedVersion,
  days: z.array(itineraryDayInputSchema).max(MAX_ITINERARY_DAYS),
});

export const archiveItineraryTemplateRequestSchema = z.strictObject({ expectedVersion, reason });
export const restoreItineraryTemplateRequestSchema = z.strictObject({ expectedVersion, reason });

export const itineraryTemplateListQuerySchema = pageQuerySchema.extend({
  /** Name, tag or destination contains (case-insensitive). */
  q: z.string().trim().min(1).max(100).optional(),
  includeArchived: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});

// ---- Responses -------------------------------------------------------------------------------

/** The itinerary item views without a row id (template items live inside the template). */
const templateItemSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("HOTEL_STAY"),
    hotel: itineraryHotelRefSchema,
    nights: z.number().int(),
    rooms: z.number().int(),
    mealPlan: mealPlanSchema.nullable(),
    roomDescription: z.string().nullable(),
  }),
  z.strictObject({
    kind: z.literal("VEHICLE"),
    vehicle: itineraryVehicleRefSchema,
    description: z.string().nullable(),
  }),
  z.strictObject({
    kind: z.literal("ACTIVITY"),
    title: z.string(),
    description: z.string().nullable(),
  }),
  z.strictObject({ kind: z.literal("NOTE"), description: z.string() }),
]);

export const itineraryTemplateDaySchema = z.strictObject({
  dayNo: z.number().int().min(1),
  title: z.string(),
  description: z.string().nullable(),
  overnightCity: z.string().nullable(),
  items: z.array(templateItemSchema),
});

export const itineraryTemplateSummarySchema = z.strictObject({
  id: idSchema,
  name: z.string().min(1),
  description: z.string().nullable(),
  tags: z.array(z.string()),
  destinations: z.array(z.string()),
  nights: z.number().int().min(0),
  summary: z.string().nullable(),
  inclusions: z.array(z.string()),
  exclusions: z.array(z.string()),
  dayCount: z.number().int().min(0),
  createdBy: employeeRefSchema,
  archived: z.boolean(),
  version: z.number().int().min(1),
  allowedActions: z.array(z.enum(ITINERARY_TEMPLATE_ALLOWED_ACTIONS)),
  createdAt: instantSchema,
  updatedAt: instantSchema,
});
export type ItineraryTemplateSummary = z.infer<typeof itineraryTemplateSummarySchema>;

export const itineraryTemplateDetailSchema = itineraryTemplateSummarySchema.extend({
  days: z.array(itineraryTemplateDaySchema),
});
export type ItineraryTemplateDetail = z.infer<typeof itineraryTemplateDetailSchema>;

/** Ordered by name. */
export const itineraryTemplateListResultSchema = pageResultSchema(itineraryTemplateSummarySchema);

// ---- Routes ----------------------------------------------------------------------------------

export const ITINERARY_TEMPLATE_ROUTES: readonly CrmRoute[] = Object.freeze([
  { method: "GET", path: "/itinerary-templates", permission: "itineraries.view" },
  { method: "GET", path: "/itinerary-templates/:id", permission: "itineraries.view" },
  { method: "POST", path: "/itinerary-templates", permission: "itineraries.create" },
  { method: "PATCH", path: "/itinerary-templates/:id", permission: "itineraries.edit" },
  { method: "PUT", path: "/itinerary-templates/:id/days", permission: "itineraries.edit" },
  { method: "POST", path: "/itinerary-templates/:id/archive", permission: "itineraries.delete" },
  { method: "POST", path: "/itinerary-templates/:id/restore", permission: "itineraries.delete" },
]);
