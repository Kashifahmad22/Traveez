/**
 * CRM-3: travellers, customer preferences, interactions and notes (D-070). Orchestrator-owned.
 *
 * Routes (all under /api/v1). Every route first loads the customer within the caller's
 * `customers.view` record scope; an out-of-scope, foreign-organisation or malformed id is the
 * standard 404. The listed key is checked in addition (CRM_ROUTES is the source for the guards).
 *
 *   GET   /customers/:id/travellers      [customers.view] ?includeArchived → travellerListResultSchema
 *   POST  /customers/:id/travellers      [customers.edit] → travellerSchema (201)
 *   PATCH /travellers/:id                [customers.edit] → travellerSchema
 *   POST  /travellers/:id/archive        [customers.edit] → travellerSchema
 *   POST  /travellers/:id/restore        [customers.edit] → travellerSchema
 *   GET   /customers/:id/preferences     [customers.view] → customerPreferencesSchema
 *   PUT   /customers/:id/preferences     [customers.edit] → customerPreferencesSchema
 *   GET   /customers/:id/interactions    [crm.view]       ?cursor&limit → interactionListResultSchema
 *   POST  /customers/:id/interactions    [crm.create]     → interactionSchema (201)
 *   GET   /customers/:id/notes           [crm.view]       ?cursor&limit → noteListResultSchema
 *   POST  /customers/:id/notes           [crm.create]     → noteSchema (201)
 *   PATCH /notes/:id                     [crm.edit]       → noteSchema (author only; others 404)
 *
 * Rules (D-070):
 * - PRIVATE notes are visible to their author and the organisation owner only. They are filtered in
 *   the database query, before the page is cut; lists carry no count. A hidden note answers 404.
 * - Interactions are immutable; a correction is a new entry. Notes are never deleted in CRM-3.
 * - Stored ActivityEvent payloads (CRM_ACTIVITY_PAYLOADS) hold ids and fixed codes only. The
 *   timeline view (timeline.ts, D-068, unchanged) is filled from the record's CURRENT state.
 * - Passport data is deferred: no passport, identity-document or visa field exists here.
 * - Preferences hold no budget, destination, dates or trip requirements (CRM-4 enquiries).
 */
import { z } from "zod";
import { calendarDateSchema, cursorResultSchema, idSchema, instantSchema } from "./common.js";
import { employeeRefSchema } from "./customers.js";
import type { PermissionKey } from "./permissions.js";
import type { HttpMethod } from "./routes.js";
import {
  INTERACTION_DIRECTIONS,
  NOTE_VISIBILITIES,
  timelineQuerySchema,
  type TimelineEventType,
} from "./timeline.js";

// ---- Routes ---------------------------------------------------------------------------------

export interface CrmRoute {
  method: HttpMethod;
  path: string;
  permission: PermissionKey;
}

export const CRM_ROUTES: readonly CrmRoute[] = Object.freeze([
  { method: "GET", path: "/customers/:id/travellers", permission: "customers.view" },
  { method: "POST", path: "/customers/:id/travellers", permission: "customers.edit" },
  { method: "PATCH", path: "/travellers/:id", permission: "customers.edit" },
  { method: "POST", path: "/travellers/:id/archive", permission: "customers.edit" },
  { method: "POST", path: "/travellers/:id/restore", permission: "customers.edit" },
  { method: "GET", path: "/customers/:id/preferences", permission: "customers.view" },
  { method: "PUT", path: "/customers/:id/preferences", permission: "customers.edit" },
  { method: "GET", path: "/customers/:id/interactions", permission: "crm.view" },
  { method: "POST", path: "/customers/:id/interactions", permission: "crm.create" },
  { method: "GET", path: "/customers/:id/notes", permission: "crm.view" },
  { method: "POST", path: "/customers/:id/notes", permission: "crm.create" },
  { method: "PATCH", path: "/notes/:id", permission: "crm.edit" },
] satisfies CrmRoute[]);

// ---- Limits and error codes (D-070 follow-up) ------------------------------------------------

/**
 * At most this many non-archived travellers per customer. Creating or restoring one more answers
 * 422 `traveller_limit_reached`; a list is never truncated.
 */
export const MAX_TRAVELLERS_PER_CUSTOMER = 50;

/**
 * 422 BUSINESS_RULE_VIOLATION codes of CRM-3, in `fieldErrors[].code` with an empty `path`:
 * - `traveller_limit_reached`: create or restore would exceed MAX_TRAVELLERS_PER_CUSTOMER.
 * - `traveller_archived`: PATCH on an archived traveller (restore it first).
 * - `already_archived` / `not_archived`: archive or restore in the wrong state.
 * - `customer_archived`: any CRM-3 mutation on an archived customer (reads stay available).
 */
export const CRM_BUSINESS_RULE_CODES = [
  "traveller_limit_reached",
  "traveller_archived",
  "already_archived",
  "not_archived",
  "customer_archived",
] as const;
export type CrmBusinessRuleCode = (typeof CRM_BUSINESS_RULE_CODES)[number];

/**
 * 400 VALIDATION_FAILED field codes the server adds beyond schema validation:
 * - `in_future`: a date of birth or interaction time later than now (server clock re-check).
 * - `invalid_cursor`: a list cursor this API did not issue.
 */
export const CRM_VALIDATION_CODES = ["in_future", "invalid_cursor"] as const;

// ---- Shared field rules -----------------------------------------------------------------------

const expectedVersion = z.number().int().min(1);
const todayUtc = () => new Date().toISOString().slice(0, 10);
const text = (max: number) => z.string().trim().min(1).max(max);
const unique = <T>(a: readonly T[]) => new Set(a).size === a.length;

// ---- Travellers (D-070 (2)) ----------------------------------------------------------------------

export const TRAVELLER_RELATIONS = [
  "SELF",
  "SPOUSE",
  "CHILD",
  "PARENT",
  "SIBLING",
  "GRANDPARENT",
  "RELATIVE",
  "FRIEND",
  "COLLEAGUE",
  "OTHER",
] as const;
export const TRAVELLER_GENDERS = ["MALE", "FEMALE", "OTHER"] as const;
export const TRAVELLER_ALLOWED_ACTIONS = ["edit", "archive", "restore"] as const;

const travellerName = text(200);
const relation = z.enum(TRAVELLER_RELATIONS);
const gender = z.enum(TRAVELLER_GENDERS);
/** Not in the future, not before 1900 (UTC date; the server re-checks). */
const dob = calendarDateSchema
  .refine((d) => d >= "1900-01-01", { error: "Enter a real date of birth" })
  .refine((d) => d <= todayUtc(), { error: "Date of birth cannot be in the future" });
/** ISO 3166-1 alpha-2, upper case. */
const nationality = z
  .string()
  .regex(/^[A-Z]{2}$/, { error: "Use a 2-letter country code, e.g. IN" });

export const createTravellerRequestSchema = z.strictObject({
  name: travellerName,
  relation,
  dob: dob.optional(),
  gender: gender.optional(),
  nationality: nationality.optional(),
});
export type CreateTravellerRequest = z.infer<typeof createTravellerRequestSchema>;

/** PATCH /travellers/:id. Null clears an optional field; 409 VERSION_CONFLICT on a stale version. */
export const updateTravellerRequestSchema = z
  .strictObject({
    expectedVersion,
    name: travellerName.optional(),
    relation: relation.optional(),
    dob: dob.nullable().optional(),
    gender: gender.nullable().optional(),
    nationality: nationality.nullable().optional(),
  })
  .refine((r) => Object.keys(r).some((k) => k !== "expectedVersion"), {
    error: "Nothing to update",
  });
export type UpdateTravellerRequest = z.infer<typeof updateTravellerRequestSchema>;

/** POST /travellers/:id/archive and /restore. */
export const travellerVersionRequestSchema = z.strictObject({ expectedVersion });

export const travellerListQuerySchema = z.strictObject({
  includeArchived: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});

export const travellerSchema = z.strictObject({
  id: idSchema,
  customerId: idSchema,
  name: z.string().min(1),
  relation,
  dob: calendarDateSchema.nullable(),
  gender: gender.nullable(),
  nationality: z.string().nullable(),
  archived: z.boolean(),
  version: z.number().int().min(1),
  createdAt: instantSchema,
  updatedAt: instantSchema,
  allowedActions: z.array(z.enum(TRAVELLER_ALLOWED_ACTIONS)),
});
export type Traveller = z.infer<typeof travellerSchema>;
/** All travellers of one customer (a family list; not paged). */
export const travellerListResultSchema = z.strictObject({ items: z.array(travellerSchema) });

// ---- Customer preferences (D-070 (5)) ---------------------------------------------------------

export const HOTEL_CATEGORIES = [
  "BUDGET",
  "THREE_STAR",
  "FOUR_STAR",
  "FIVE_STAR",
  "LUXURY",
  "HOMESTAY",
] as const;
export const ROOM_PREFERENCES = ["DOUBLE", "TWIN", "TRIPLE", "FAMILY_ROOM", "SUITE"] as const;
/** Indian hotel meal plans: room only, breakfast, breakfast + one meal, all meals. */
export const MEAL_PLANS = ["EP", "CP", "MAP", "AP"] as const;
export const DIETARY_NEEDS = [
  "VEGETARIAN",
  "NON_VEGETARIAN",
  "EGGETARIAN",
  "JAIN",
  "VEGAN",
  "HALAL",
  "GLUTEN_FREE",
] as const;
export const TRANSPORT_PREFERENCES = [
  "SEDAN",
  "SUV",
  "TEMPO_TRAVELLER",
  "MINI_BUS",
  "BUS",
] as const;
export const MAX_PREFERENCE_INTERESTS = 10;

/** Section names used by `customer.preferences_updated` (one per field). */
export const PREFERENCE_SECTIONS = [
  "hotelCategory",
  "roomPreference",
  "mealPlan",
  "dietary",
  "dietaryNotes",
  "transport",
  "interests",
  "remarks",
] as const;
export type PreferenceSection = (typeof PREFERENCE_SECTIONS)[number];

const preferenceFields = {
  hotelCategory: z.enum(HOTEL_CATEGORIES).nullable(),
  roomPreference: z.enum(ROOM_PREFERENCES).nullable(),
  mealPlan: z.enum(MEAL_PLANS).nullable(),
  dietary: z
    .array(z.enum(DIETARY_NEEDS))
    .max(DIETARY_NEEDS.length)
    .refine(unique, { error: "Listed twice" }),
  /** Free text for needs the list does not cover (allergies, no onion/garlic…). */
  dietaryNotes: text(300).nullable(),
  transport: z.enum(TRANSPORT_PREFERENCES).nullable(),
  interests: z
    .array(text(40))
    .max(MAX_PREFERENCE_INTERESTS)
    .refine(unique, { error: "Listed twice" }),
  remarks: text(1000).nullable(),
};

/**
 * PUT /customers/:id/preferences replaces the whole set. `expectedVersion` is 0 when none has been
 * saved yet (409 VERSION_CONFLICT otherwise). Omitted fields are cleared.
 */
export const putCustomerPreferencesRequestSchema = z.strictObject({
  expectedVersion: z.number().int().min(0),
  hotelCategory: preferenceFields.hotelCategory.default(null),
  roomPreference: preferenceFields.roomPreference.default(null),
  mealPlan: preferenceFields.mealPlan.default(null),
  dietary: preferenceFields.dietary.default([]),
  dietaryNotes: preferenceFields.dietaryNotes.default(null),
  transport: preferenceFields.transport.default(null),
  interests: preferenceFields.interests.default([]),
  remarks: preferenceFields.remarks.default(null),
});
export type PutCustomerPreferencesRequest = z.infer<typeof putCustomerPreferencesRequestSchema>;

/** GET/PUT result. Before the first save: empty fields, version 0, no updater. */
export const customerPreferencesSchema = z.strictObject({
  customerId: idSchema,
  ...preferenceFields,
  version: z.number().int().min(0),
  updatedAt: instantSchema.nullable(),
  updatedBy: employeeRefSchema.nullable(),
});
export type CustomerPreferences = z.infer<typeof customerPreferencesSchema>;

// ---- Interactions (D-070 (4)) -----------------------------------------------------------------

/** Channels an employee can log in CRM-3 (the timeline view enum also lists SMS for later). */
export const INTERACTION_TYPES = ["CALL", "WHATSAPP", "EMAIL", "MEETING", "OTHER"] as const;
/** Allowed clock skew for "not in the future". */
const FUTURE_SKEW_MS = 5 * 60_000;

export const createInteractionRequestSchema = z.strictObject({
  channel: z.enum(INTERACTION_TYPES),
  direction: z.enum(INTERACTION_DIRECTIONS),
  summary: text(2000),
  occurredAt: instantSchema.refine((t) => Date.parse(t) <= Date.now() + FUTURE_SKEW_MS, {
    error: "Cannot be in the future",
  }),
});
export type CreateInteractionRequest = z.infer<typeof createInteractionRequestSchema>;

/** Immutable record: no update request and no allowed actions. */
export const interactionSchema = z.strictObject({
  id: idSchema,
  customerId: idSchema,
  channel: z.enum(INTERACTION_TYPES),
  direction: z.enum(INTERACTION_DIRECTIONS),
  summary: z.string().min(1),
  occurredAt: instantSchema,
  /** Who logged it. */
  employee: employeeRefSchema,
  createdAt: instantSchema,
});
export type Interaction = z.infer<typeof interactionSchema>;

/** Order: occurredAt desc, id desc. Same opaque cursor as the timeline; a bad cursor is a 400. */
export const interactionListQuerySchema = timelineQuerySchema;
export const interactionListResultSchema = cursorResultSchema(interactionSchema);

// ---- Notes (D-070 (3)) ------------------------------------------------------------------------

export const NOTE_ALLOWED_ACTIONS = ["edit"] as const;
const noteBody = text(5000);
const visibility = z.enum(NOTE_VISIBILITIES);

/** POST /customers/:id/notes. Visibility is always explicit. */
export const createNoteRequestSchema = z.strictObject({ body: noteBody, visibility });
export type CreateNoteRequest = z.infer<typeof createNoteRequestSchema>;

/** PATCH /notes/:id: the author only. Body and/or visibility. */
export const updateNoteRequestSchema = z
  .strictObject({ expectedVersion, body: noteBody.optional(), visibility: visibility.optional() })
  .refine((r) => r.body !== undefined || r.visibility !== undefined, {
    error: "Nothing to update",
  });
export type UpdateNoteRequest = z.infer<typeof updateNoteRequestSchema>;

/**
 * One note. Enquiry notes (CRM-4, D-072) use this same view: `customerId` is the enquiry's customer
 * and the enquiry is implied by the route that listed them (`GET /enquiries/:id/notes`), so the view
 * carries no `enquiryId`.
 */
export const noteSchema = z.strictObject({
  id: idSchema,
  customerId: idSchema,
  body: z.string().min(1),
  visibility,
  author: employeeRefSchema,
  version: z.number().int().min(1),
  createdAt: instantSchema,
  updatedAt: instantSchema,
  allowedActions: z.array(z.enum(NOTE_ALLOWED_ACTIONS)),
});
export type Note = z.infer<typeof noteSchema>;

/** Order: createdAt desc, id desc. No count: it would reveal hidden PRIVATE notes. */
export const noteListQuerySchema = timelineQuerySchema;
export const noteListResultSchema = cursorResultSchema(noteSchema);

// ---- Stored ActivityEvent payloads (D-070 (1)) -----------------------------------------------

const travellerPayload = z.strictObject({ travellerId: idSchema });
const notePayload = z.strictObject({ noteId: idSchema });

/**
 * What CRM-3-BE stores in ActivityEvent.payload: ids and fixed codes only. Names, summaries, note
 * text and visibility are read from the current record when the timeline is served.
 */
export const CRM_ACTIVITY_PAYLOADS = {
  "customer.preferences_updated": z.strictObject({
    changedSections: z
      .array(z.enum(PREFERENCE_SECTIONS))
      .min(1)
      .refine(unique, { error: "Listed twice" }),
  }),
  "traveller.added": travellerPayload,
  "traveller.updated": travellerPayload,
  "traveller.removed": travellerPayload,
  "interaction.logged": z.strictObject({
    interactionId: idSchema,
    channel: z.enum(INTERACTION_TYPES),
    direction: z.enum(INTERACTION_DIRECTIONS),
  }),
  "note.created": notePayload,
  "note.updated": notePayload,
} as const satisfies Partial<Record<TimelineEventType, z.ZodType>>;
export type CrmActivityType = keyof typeof CRM_ACTIVITY_PAYLOADS;
