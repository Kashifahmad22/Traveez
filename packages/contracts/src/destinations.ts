/**
 * SUP-4: the managed destination list (D-087). Orchestrator-owned.
 *
 * Owner decision (22 Dec 2026): destinations become a managed list that enquiries and itineraries
 * pick from, with free text still allowed for places not on the list yet. Enquiry and itinerary
 * `destinations` stay a list of names (CRM-4, ENG-2 unchanged): the picker fills in a destination's
 * canonical `name`; a name not on the list is still accepted.
 *
 * Management (organisation reference data, no record scope; foreign or missing id → 404):
 *   GET  /destinations?…                 [settings.view] → destinationListResultSchema
 *   GET  /destinations/:id               [settings.view] → destinationSchema
 *   POST /destinations                   [settings.edit] → destinationSchema (201)
 *   PATCH /destinations/:id              [settings.edit] → destinationSchema
 *   POST /destinations/:id/archive       [settings.edit] → destinationSchema
 *   POST /destinations/:id/restore       [settings.edit] → destinationSchema
 * Picker, for everyone who writes enquiries or itineraries (itinerary writes already need
 * `enquiries.view` on the enquiry):
 *   GET  /destinations/options?q&limit   [enquiries.view] → destinationOptionsResultSchema
 *   Active destinations whose name or an alias contains `q` (case-insensitive), names starting with
 *   `q` first, then by name. Options carry no ids of people, no aliases and no audit data.
 *
 * Hierarchy COUNTRY > STATE > CITY > AREA. A country has an ISO 3166-1 alpha-2 code and no parent;
 * every other destination has a parent of a strictly higher rank (a city may sit directly under a
 * country) and takes the parent's country. `isDomestic` = country IN. Names are unique, ignoring
 * case and repeated spaces, among the active children of one parent (and among active countries)
 * → 422 `duplicate_name`. A parent that is archived, of another organisation or missing → 422
 * `parent_not_available` (one code for every reason); a rank that is not higher → 422
 * `parent_rank`. Archiving a destination with active children → 422 `has_active_children`;
 * restoring one whose parent is archived → 422 `parent_archived`; archive/restore twice → 422
 * `already_archived` / `not_archived`; editing an archived one → 422 `record_archived`. Type and
 * country never change; moving to another parent keeps the country (the new parent's country must
 * match → 422 `parent_not_available`). Writes carry `expectedVersion` (409 when stale) and are
 * audited in the same transaction.
 */
import { z } from "zod";
import { idSchema, instantSchema, pageQuerySchema, pageResultSchema } from "./common.js";
import type { CrmRoute } from "./crm.js";

export const DESTINATIONS_BUSINESS_RULE_CODES = [
  "duplicate_name",
  "parent_not_available",
  "parent_rank",
  "has_active_children",
  "parent_archived",
  "already_archived",
  "not_archived",
  "record_archived",
] as const;
export type DestinationsBusinessRuleCode = (typeof DESTINATIONS_BUSINESS_RULE_CODES)[number];

export const DESTINATION_TYPES = ["COUNTRY", "STATE", "CITY", "AREA"] as const;
export const destinationTypeSchema = z.enum(DESTINATION_TYPES);
export type DestinationType = z.infer<typeof destinationTypeSchema>;

export const MAX_DESTINATION_ALIASES = 10;
/** The agency's home country: destinations there are domestic. */
export const HOME_COUNTRY = "IN";

const expectedVersion = z.number().int().min(1);
const reason = z.string().trim().min(5).max(500);
const name = z.string().trim().min(1).max(80);
const alias = z.string().trim().min(1).max(80);
const aliases = z.array(alias).max(MAX_DESTINATION_ALIASES);
const countryCode = z
  .string()
  .regex(/^[A-Z]{2}$/, { error: "Use a 2-letter ISO country code, e.g. IN" });

/** True when a destination of type `parent` may hold one of type `child` (strictly higher rank). */
export function destinationParentAllowed(parent: DestinationType, child: DestinationType): boolean {
  return DESTINATION_TYPES.indexOf(parent) < DESTINATION_TYPES.indexOf(child);
}

export function isDomesticCountry(code: string): boolean {
  return code === HOME_COUNTRY;
}

/** "Calangute, Goa, India": the names from the place up to its country. */
export function destinationPath(namesUpward: readonly string[]): string {
  return namesUpward.join(", ");
}

// ---- Requests --------------------------------------------------------------------------------

export const createDestinationRequestSchema = z
  .strictObject({
    type: destinationTypeSchema,
    name,
    parentId: idSchema.optional(),
    /** Countries only; everything else takes its parent's country. */
    countryCode: countryCode.optional(),
    aliases: aliases.default([]),
  })
  .superRefine((r, ctx) => {
    if (r.type === "COUNTRY") {
      if (r.countryCode === undefined)
        ctx.addIssue({
          code: "custom",
          path: ["countryCode"],
          message: "A country needs its code",
        });
      if (r.parentId !== undefined)
        ctx.addIssue({ code: "custom", path: ["parentId"], message: "A country has no parent" });
    } else {
      if (r.parentId === undefined)
        ctx.addIssue({ code: "custom", path: ["parentId"], message: "Choose where this place is" });
      if (r.countryCode !== undefined)
        ctx.addIssue({
          code: "custom",
          path: ["countryCode"],
          message: "Only a country has a code; this place takes its parent's",
        });
    }
  });
export type CreateDestinationRequest = z.infer<typeof createDestinationRequestSchema>;

export const updateDestinationRequestSchema = z
  .strictObject({
    expectedVersion,
    name: name.optional(),
    /** Not for countries. */
    parentId: idSchema.optional(),
    aliases: aliases.optional(),
  })
  .refine((r) => Object.keys(r).some((k) => k !== "expectedVersion"), {
    error: "Nothing to update",
  });
export type UpdateDestinationRequest = z.infer<typeof updateDestinationRequestSchema>;

export const archiveDestinationRequestSchema = z.strictObject({ expectedVersion, reason });
export const restoreDestinationRequestSchema = z.strictObject({ expectedVersion, reason });

// ---- Responses -------------------------------------------------------------------------------

const parentRef = z.strictObject({
  id: idSchema,
  name: z.string().min(1),
  type: destinationTypeSchema,
});

export const destinationSchema = z.strictObject({
  id: idSchema,
  type: destinationTypeSchema,
  name: z.string().min(1),
  aliases: z.array(z.string()),
  parent: parentRef.nullable(),
  countryCode: z.string().length(2),
  isDomestic: z.boolean(),
  /** destinationPath of this place, e.g. "Goa, India". */
  path: z.string().min(1),
  activeChildCount: z.number().int().min(0),
  archived: z.boolean(),
  version: z.number().int().min(1),
  createdAt: instantSchema,
  updatedAt: instantSchema,
});
export type Destination = z.infer<typeof destinationSchema>;

export const destinationListQuerySchema = pageQuerySchema.extend({
  q: z.string().trim().min(1).max(80).optional(),
  type: destinationTypeSchema.optional(),
  /** Direct children of this destination. */
  parentId: idSchema.optional(),
  domestic: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  includeArchived: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});
export type DestinationListQuery = z.infer<typeof destinationListQuerySchema>;
/** Ordered by path. */
export const destinationListResultSchema = pageResultSchema(destinationSchema);

// ---- Picker ----------------------------------------------------------------------------------

export const destinationOptionSchema = z.strictObject({
  id: idSchema,
  type: destinationTypeSchema,
  name: z.string().min(1),
  path: z.string().min(1),
  isDomestic: z.boolean(),
});
export type DestinationOption = z.infer<typeof destinationOptionSchema>;

export const destinationOptionsQuerySchema = z.strictObject({
  q: z.string().trim().min(1).max(80),
  limit: z.coerce.number().int().min(1).max(20).default(10),
});
export const destinationOptionsResultSchema = z.strictObject({
  items: z.array(destinationOptionSchema),
});

// ---- Routes ----------------------------------------------------------------------------------

export const DESTINATIONS_ROUTES: readonly CrmRoute[] = Object.freeze([
  { method: "GET", path: "/destinations/options", permission: "enquiries.view" },
  { method: "GET", path: "/destinations", permission: "settings.view" },
  { method: "GET", path: "/destinations/:id", permission: "settings.view" },
  { method: "POST", path: "/destinations", permission: "settings.edit" },
  { method: "PATCH", path: "/destinations/:id", permission: "settings.edit" },
  { method: "POST", path: "/destinations/:id/archive", permission: "settings.edit" },
  { method: "POST", path: "/destinations/:id/restore", permission: "settings.edit" },
]);
