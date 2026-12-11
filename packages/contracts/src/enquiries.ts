/**
 * CRM-4: enquiries (D-072). Orchestrator-owned.
 *
 * An enquiry is one travel opportunity of an existing customer; a customer has many. "Lead" is not
 * a record: an enquiry in NEW or CONTACTED is a lead. Itineraries (several alternatives) and
 * quotations (immutable versions) will belong to an enquiry in later phases.
 *
 * Routes (all under /api/v1). Enquiry record scope works like customers (EMPLOYEE_ACCESS §4.3):
 * own = owner, assigned = + ResourceAssignment(ENQUIRY), department, all. An enquiry outside the
 * caller's `enquiries.view` scope, in another organisation or with a malformed id is the standard
 * 404; mutations also need the scope of their own key. ENQUIRY_ROUTES is the source for guards.
 *
 *   GET   /enquiries                          [enquiries.view]   page; filters only narrow
 *   POST  /enquiries                          [enquiries.create] customer within customers.view scope
 *   GET   /enquiries/owner-candidates         [enquiries.assign] owner on create
 *   GET   /enquiries/:id                      [enquiries.view]
 *   PATCH /enquiries/:id                      [enquiries.edit]
 *   POST  /enquiries/:id/status               [enquiries.edit]   ENQUIRY_TRANSITIONS
 *   POST  /enquiries/:id/archive | /restore   [enquiries.delete]
 *   POST  /enquiries/:id/owner                [enquiries.assign] same rules as customers (D-050)
 *   GET   /enquiries/:id/transfer-candidates  [enquiries.assign]
 *   GET   /enquiries/:id/timeline             [enquiries.view]   this enquiry's events (timeline.ts)
 *   GET   /enquiries/:id/notes                [crm.view]         CRM-3 note views (crm.ts)
 *   POST  /enquiries/:id/notes                [crm.create]       PATCH stays /notes/:id
 *
 * - No supplier cost, rate, margin or payment data is part of any enquiry view. `budgetPaise` is the
 *   customer's own stated budget.
 * - The enquiry view embeds only the customer's id, name and primary phone (needed to call or
 *   WhatsApp them); the full customer record still needs customers.view scope.
 * - Mutations on an archived enquiry, or on one whose customer is archived, answer 422
 *   `enquiry_archived` / `customer_archived` (except restore).
 */
import { z } from "zod";
import {
  calendarDateSchema,
  idSchema,
  instantSchema,
  pageQuerySchema,
  pageResultSchema,
} from "./common.js";
import type { CrmRoute } from "./crm.js";
import { CUSTOMER_SOURCES, employeeRefSchema, phoneE164Schema } from "./customers.js";
import { nonNegativePaiseSchema } from "./money.js";

// ---- Lifecycle (D-072) --------------------------------------------------------------------

export const ENQUIRY_STATUSES = [
  "NEW",
  "CONTACTED",
  "QUALIFIED",
  "QUOTATION_IN_PROGRESS",
  "QUOTATION_SENT",
  "WON",
  "LOST",
] as const;
export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];
export const enquiryStatusSchema = z.enum(ENQUIRY_STATUSES);

/**
 * Allowed manual transitions. LOST is reachable from every open status and can be reopened.
 * QUOTATION_SENT and WON are set manually until the quotation and booking phases set them.
 */
export const ENQUIRY_TRANSITIONS = Object.freeze({
  NEW: ["CONTACTED", "QUALIFIED", "LOST"],
  CONTACTED: ["QUALIFIED", "LOST"],
  QUALIFIED: ["QUOTATION_IN_PROGRESS", "LOST"],
  QUOTATION_IN_PROGRESS: ["QUOTATION_SENT", "LOST"],
  QUOTATION_SENT: ["QUOTATION_IN_PROGRESS", "WON", "LOST"],
  WON: [],
  LOST: ["CONTACTED"],
} as const satisfies Record<EnquiryStatus, readonly EnquiryStatus[]>);

export function canTransitionEnquiry(from: EnquiryStatus, to: EnquiryStatus): boolean {
  return (ENQUIRY_TRANSITIONS[from] as readonly EnquiryStatus[]).includes(to);
}

/**
 * Pipeline stages (CRM-6, D-083): every status is in exactly one. A lead is an enquiry in NEW or
 * CONTACTED (D-019). The dashboard CRM counts use the same split as the `stage` list filter.
 */
export const ENQUIRY_STAGES = Object.freeze({
  lead: ["NEW", "CONTACTED"],
  active: ["QUALIFIED", "QUOTATION_IN_PROGRESS", "QUOTATION_SENT"],
  closed: ["WON", "LOST"],
} as const satisfies Record<string, readonly EnquiryStatus[]>);
export type EnquiryStage = keyof typeof ENQUIRY_STAGES;
export const ENQUIRY_STAGE_KEYS = Object.keys(ENQUIRY_STAGES) as [EnquiryStage, ...EnquiryStage[]];

export const ENQUIRY_LOST_REASONS = [
  "PRICE",
  "PLANS_CHANGED",
  "BOOKED_ELSEWHERE",
  "NO_RESPONSE",
  "NOT_INTERESTED",
  "OTHER",
] as const;
export const ENQUIRY_PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export const TRIP_TYPES = ["DOMESTIC", "INTERNATIONAL"] as const;
export const ENQUIRY_ALLOWED_ACTIONS = [
  "edit",
  "change_status",
  "archive",
  "restore",
  "transfer_owner",
] as const;

/** 422 BUSINESS_RULE_VIOLATION codes (fieldErrors[].code, empty path). */
export const ENQUIRY_BUSINESS_RULE_CODES = [
  "invalid_transition",
  "enquiry_archived",
  "customer_archived",
  "already_archived",
  "not_archived",
] as const;

// ---- Fields ---------------------------------------------------------------------------------

export const MAX_ENQUIRY_DESTINATIONS = 10;
export const MAX_ENQUIRY_PAX = 50;

const text = (max: number) => z.string().trim().min(1).max(max);
const destinations = z
  .array(text(100))
  .min(1)
  .max(MAX_ENQUIRY_DESTINATIONS)
  .refine((a) => new Set(a.map((d) => d.toLowerCase())).size === a.length, {
    error: "Listed twice",
  });
const adults = z.number().int().min(1).max(MAX_ENQUIRY_PAX);
const childAges = z.array(z.number().int().min(0).max(17)).max(MAX_ENQUIRY_PAX);
const infants = z.number().int().min(0).max(MAX_ENQUIRY_PAX);
const nights = z.number().int().min(1).max(90);
const priority = z.enum(ENQUIRY_PRIORITIES);
const source = z.enum(CUSTOMER_SOURCES);
const tripType = z.enum(TRIP_TYPES);
const reason = z.string().trim().min(5).max(500);

const DAY_MS = 86_400_000;
interface DateFields {
  travelStart?: string | null | undefined;
  travelEnd?: string | null | undefined;
  nights?: number | null | undefined;
}
/** End not before start; when both dates and nights are given, nights = the days between. */
function checkDates(r: DateFields, ctx: z.RefinementCtx): void {
  if (r.travelStart == null || r.travelEnd == null) return;
  const diff = (Date.parse(r.travelEnd) - Date.parse(r.travelStart)) / DAY_MS;
  if (diff < 0) {
    ctx.addIssue({ code: "custom", path: ["travelEnd"], message: "Ends before it starts" });
  } else if (r.nights != null && r.nights !== diff) {
    ctx.addIssue({ code: "custom", path: ["nights"], message: "Does not match the dates" });
  }
}

/**
 * POST /enquiries. The creator is the owner unless `ownerEmployeeId` is given (needs
 * enquiries.assign; same candidate rules as customers). Status starts at NEW. When both dates are
 * given and `nights` is omitted, the server stores the days between them.
 */
export const createEnquiryRequestSchema = z
  .strictObject({
    customerId: idSchema,
    destinations,
    tripType: tripType.default("DOMESTIC"),
    startingCity: text(100).optional(),
    travelStart: calendarDateSchema.optional(),
    travelEnd: calendarDateSchema.optional(),
    flexibleDates: z.boolean().default(false),
    nights: nights.optional(),
    adults,
    childAges: childAges.default([]),
    infants: infants.default(0),
    requirements: text(2000).optional(),
    budgetPaise: nonNegativePaiseSchema.optional(),
    source: source.optional(),
    priority: priority.default("NORMAL"),
    remarks: text(2000).optional(),
    ownerEmployeeId: idSchema.optional(),
  })
  .superRefine(checkDates);
export type CreateEnquiryRequest = z.infer<typeof createEnquiryRequestSchema>;

/**
 * PATCH /enquiries/:id. Null clears an optional field. Status, owner, customer and archive state
 * have their own endpoints. The server re-checks dates against stored values.
 */
export const updateEnquiryRequestSchema = z
  .strictObject({
    expectedVersion: z.number().int().min(1),
    destinations: destinations.optional(),
    tripType: tripType.optional(),
    startingCity: text(100).nullable().optional(),
    travelStart: calendarDateSchema.nullable().optional(),
    travelEnd: calendarDateSchema.nullable().optional(),
    flexibleDates: z.boolean().optional(),
    nights: nights.nullable().optional(),
    adults: adults.optional(),
    childAges: childAges.optional(),
    infants: infants.optional(),
    requirements: text(2000).nullable().optional(),
    budgetPaise: nonNegativePaiseSchema.nullable().optional(),
    source: source.nullable().optional(),
    priority: priority.optional(),
    remarks: text(2000).nullable().optional(),
  })
  .refine((r) => Object.keys(r).some((k) => k !== "expectedVersion"), {
    error: "Nothing to update",
  })
  .superRefine(checkDates);
export type UpdateEnquiryRequest = z.infer<typeof updateEnquiryRequestSchema>;

/** Names `enquiry.updated` may list (field names only, never values). */
export const ENQUIRY_UPDATABLE_FIELDS = [
  "destinations",
  "tripType",
  "startingCity",
  "travelStart",
  "travelEnd",
  "flexibleDates",
  "nights",
  "adults",
  "childAges",
  "infants",
  "requirements",
  "budgetPaise",
  "source",
  "priority",
  "remarks",
] as const;

/** POST /enquiries/:id/status. 422 `invalid_transition` outside ENQUIRY_TRANSITIONS. */
export const changeEnquiryStatusRequestSchema = z
  .strictObject({
    expectedVersion: z.number().int().min(1),
    to: enquiryStatusSchema,
    lostReason: z.enum(ENQUIRY_LOST_REASONS).optional(),
  })
  .superRefine((r, ctx) => {
    if (r.to === "LOST" && r.lostReason === undefined) {
      ctx.addIssue({ code: "custom", path: ["lostReason"], message: "Choose why it was lost" });
    }
    if (r.to !== "LOST" && r.lostReason !== undefined) {
      ctx.addIssue({ code: "custom", path: ["lostReason"], message: "Only when lost" });
    }
  });
export type ChangeEnquiryStatusRequest = z.infer<typeof changeEnquiryStatusRequestSchema>;

/** POST /enquiries/:id/archive and /restore [enquiries.delete]. */
export const archiveEnquiryRequestSchema = z.strictObject({ reason });
export const restoreEnquiryRequestSchema = z.strictObject({ reason });

/** POST /enquiries/:id/owner [enquiries.assign]. Rules as customers.ts transfer (D-050). */
export const transferEnquiryOwnerRequestSchema = z.strictObject({
  employeeId: idSchema,
  reason,
  expectedVersion: z.number().int().min(1),
});

// ---- Views ----------------------------------------------------------------------------------

const customerRef = z.strictObject({ id: idSchema, displayName: z.string().min(1) });

/** List row (GET /enquiries). */
export const enquirySummarySchema = z.strictObject({
  id: idSchema,
  customer: customerRef,
  status: enquiryStatusSchema,
  priority,
  destinations: z.array(z.string()),
  travelStart: calendarDateSchema.nullable(),
  travelEnd: calendarDateSchema.nullable(),
  nights: z.number().int().nullable(),
  adults: z.number().int(),
  childAges: z.array(z.number().int()),
  infants: z.number().int(),
  budgetPaise: nonNegativePaiseSchema.nullable(),
  owner: employeeRefSchema,
  archived: z.boolean(),
  updatedAt: instantSchema,
});
export type EnquirySummary = z.infer<typeof enquirySummarySchema>;

/** Single enquiry (GET/POST/PATCH and actions). */
export const enquiryDetailSchema = enquirySummarySchema.extend({
  customer: customerRef.extend({ phoneE164: phoneE164Schema }),
  source: source.nullable(),
  tripType,
  startingCity: z.string().nullable(),
  flexibleDates: z.boolean(),
  requirements: z.string().nullable(),
  remarks: z.string().nullable(),
  lostReason: z.enum(ENQUIRY_LOST_REASONS).nullable(),
  departmentId: idSchema.nullable(),
  createdBy: employeeRefSchema.nullable(),
  createdAt: instantSchema,
  version: z.number().int().min(1),
  allowedActions: z.array(z.enum(ENQUIRY_ALLOWED_ACTIONS)),
});
export type EnquiryDetail = z.infer<typeof enquiryDetailSchema>;

// ---- List query -------------------------------------------------------------------------------

export const ENQUIRY_SORTS = [
  "updatedAt",
  "-updatedAt",
  "createdAt",
  "-createdAt",
  "travelStart",
  "-travelStart",
] as const;

/**
 * GET /enquiries. `q` matches customer name, phone digits or a destination. Filters only narrow.
 * `stage` keeps the statuses of ENQUIRY_STAGES (with `status`, both apply). `createdFrom` keeps
 * enquiries created on or after that Asia/Kolkata calendar date (CRM-6: the dashboard links here).
 */
export const enquiryListQuerySchema = pageQuerySchema.extend({
  q: z.string().trim().min(1).max(100).optional(),
  customerId: idSchema.optional(),
  status: enquiryStatusSchema.optional(),
  stage: z.enum(ENQUIRY_STAGE_KEYS).optional(),
  createdFrom: calendarDateSchema.optional(),
  priority: priority.optional(),
  ownerEmployeeId: idSchema.optional(),
  includeArchived: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  sort: z.enum(ENQUIRY_SORTS).default("-updatedAt"),
});
export type EnquiryListQuery = z.infer<typeof enquiryListQuerySchema>;
export const enquiryListResultSchema = pageResultSchema(enquirySummarySchema);

// ---- Routes -----------------------------------------------------------------------------------

export const ENQUIRY_ROUTES: readonly CrmRoute[] = Object.freeze([
  { method: "GET", path: "/enquiries", permission: "enquiries.view" },
  { method: "POST", path: "/enquiries", permission: "enquiries.create" },
  { method: "GET", path: "/enquiries/owner-candidates", permission: "enquiries.assign" },
  { method: "GET", path: "/enquiries/:id", permission: "enquiries.view" },
  { method: "PATCH", path: "/enquiries/:id", permission: "enquiries.edit" },
  { method: "POST", path: "/enquiries/:id/status", permission: "enquiries.edit" },
  { method: "POST", path: "/enquiries/:id/archive", permission: "enquiries.delete" },
  { method: "POST", path: "/enquiries/:id/restore", permission: "enquiries.delete" },
  { method: "POST", path: "/enquiries/:id/owner", permission: "enquiries.assign" },
  { method: "GET", path: "/enquiries/:id/transfer-candidates", permission: "enquiries.assign" },
  { method: "GET", path: "/enquiries/:id/timeline", permission: "enquiries.view" },
  { method: "GET", path: "/enquiries/:id/notes", permission: "crm.view" },
  { method: "POST", path: "/enquiries/:id/notes", permission: "crm.create" },
] satisfies CrmRoute[]);

// ---- Stored ActivityEvent payloads (ids and codes only, as D-070) ----------------------------

/** What CRM-4-BE stores; the timeline view (timeline.ts) is filled from current state. */
export const ENQUIRY_ACTIVITY_PAYLOADS = {
  "enquiry.created": z.strictObject({ enquiryId: idSchema, status: enquiryStatusSchema }),
  "enquiry.updated": z.strictObject({
    enquiryId: idSchema,
    changedFields: z.array(z.enum(ENQUIRY_UPDATABLE_FIELDS)).min(1),
  }),
  "enquiry.status_changed": z.strictObject({
    enquiryId: idSchema,
    from: enquiryStatusSchema,
    to: enquiryStatusSchema,
    lostReason: z.enum(ENQUIRY_LOST_REASONS).nullable(),
  }),
  "enquiry.owner_changed": z.strictObject({
    enquiryId: idSchema,
    fromEmployeeId: idSchema.nullable(),
    toEmployeeId: idSchema,
  }),
} as const;
