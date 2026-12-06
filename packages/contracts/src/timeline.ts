/**
 * Customer 360 timeline contract (CRM-2-C, D-068).
 *
 *   GET /customers/{id}/timeline   [customers.view, record scope]   ?cursor&limit → TimelineResult
 *
 * - The registry lists the Phase 2 event types only. Payment, refund and supplier-cost types are
 *   added with their own sensitivity in the phase that builds them; FINANCIAL and COST exist now
 *   so the shared policy is tested against them (synthetic fixtures).
 * - `canSeeTimelineEvent` is the single visibility rule. The API applies it to every event before
 *   serialising; the UI never filters or unhides anything. Facts only the API can compute (the
 *   related record is in the viewer's scope; the private audience, taken from the record's CURRENT
 *   state) are passed in as `TimelineEventAccess`.
 * - An inaccessible, foreign-org or malformed customer id is the standard 404 (NOT_FOUND_DETAIL).
 * - Order: occurredAt desc, then id desc (keyset). The cursor is opaque; a cursor that does not
 *   decode is a 400. Events committed before the first page are never duplicated or skipped;
 *   newer events appear on a refresh. occurredAt is stored at millisecond precision. A page holds
 *   `limit` visible items unless none are left (short pages would hint at hidden events).
 */
import { z } from "zod";
import { cursorQuerySchema, cursorResultSchema, idSchema, instantSchema } from "./common.js";
import { CUSTOMER_TYPES, employeeRefSchema } from "./customers.js";
import type { Module, SensitivePermission } from "./permissions.js";

// ---- Registry ------------------------------------------------------------------------------

export const EVENT_SENSITIVITIES = ["NORMAL", "FINANCIAL", "COST"] as const;
export type EventSensitivity = (typeof EVENT_SENSITIVITIES)[number];

/** Modules whose `.view` an event may require (customers.view is always required). */
export const TIMELINE_MODULES = ["customers", "crm", "enquiries", "followups"] as const;
export type TimelineModule = (typeof TIMELINE_MODULES)[number];

export const TIMELINE_ENTITIES = [
  "CUSTOMER",
  "ACCESS_REQUEST",
  "TRAVELLER",
  "INTERACTION",
  "NOTE",
  "ENQUIRY",
  "TASK",
] as const;
export type TimelineEntity = (typeof TIMELINE_ENTITIES)[number];

export interface TimelineEventDefinition {
  sensitivity: EventSensitivity;
  module: TimelineModule;
  entity: TimelineEntity;
  /** Roadmap task that writes the event. */
  producer: "CRM-2-BE" | "CRM-3-BE" | "CRM-4-BE" | "CRM-5-BE";
  /** Whether an event of this type may carry a private audience (private notes and tasks). */
  privatable: boolean;
}

const def = (
  module: TimelineModule,
  entity: TimelineEntity,
  producer: TimelineEventDefinition["producer"],
  privatable = false,
): TimelineEventDefinition => ({ sensitivity: "NORMAL", module, entity, producer, privatable });

export const TIMELINE_EVENT_REGISTRY = Object.freeze({
  // CRM-1 records, written from CRM-2-BE on.
  "customer.created": def("customers", "CUSTOMER", "CRM-2-BE"),
  "customer.updated": def("customers", "CUSTOMER", "CRM-2-BE"),
  "customer.archived": def("customers", "CUSTOMER", "CRM-2-BE"),
  "customer.restored": def("customers", "CUSTOMER", "CRM-2-BE"),
  "customer.owner_changed": def("customers", "CUSTOMER", "CRM-2-BE"),
  "customer.access_requested": def("customers", "ACCESS_REQUEST", "CRM-2-BE"),
  "customer.access_approved": def("customers", "ACCESS_REQUEST", "CRM-2-BE"),
  "customer.access_rejected": def("customers", "ACCESS_REQUEST", "CRM-2-BE"),
  "customer.access_cancelled": def("customers", "ACCESS_REQUEST", "CRM-2-BE"),
  // CRM-3
  "customer.preferences_updated": def("customers", "CUSTOMER", "CRM-3-BE"),
  "traveller.added": def("customers", "TRAVELLER", "CRM-3-BE"),
  "traveller.updated": def("customers", "TRAVELLER", "CRM-3-BE"),
  "traveller.removed": def("customers", "TRAVELLER", "CRM-3-BE"),
  "interaction.logged": def("crm", "INTERACTION", "CRM-3-BE"),
  "note.created": def("crm", "NOTE", "CRM-3-BE", true),
  "note.updated": def("crm", "NOTE", "CRM-3-BE", true),
  // CRM-4
  "enquiry.created": def("enquiries", "ENQUIRY", "CRM-4-BE"),
  "enquiry.updated": def("enquiries", "ENQUIRY", "CRM-4-BE"),
  "enquiry.status_changed": def("enquiries", "ENQUIRY", "CRM-4-BE"),
  "enquiry.owner_changed": def("enquiries", "ENQUIRY", "CRM-4-BE"),
  // CRM-5
  "task.created": def("followups", "TASK", "CRM-5-BE", true),
  "task.updated": def("followups", "TASK", "CRM-5-BE", true),
  "task.completed": def("followups", "TASK", "CRM-5-BE", true),
  "task.reassigned": def("followups", "TASK", "CRM-5-BE", true),
} as const);

export type TimelineEventType = keyof typeof TIMELINE_EVENT_REGISTRY;
export const TIMELINE_EVENT_TYPES = Object.freeze(
  Object.keys(TIMELINE_EVENT_REGISTRY) as TimelineEventType[],
);
export const timelineEventTypeSchema = z.enum(
  TIMELINE_EVENT_TYPES as unknown as [TimelineEventType, ...TimelineEventType[]],
);

// ---- Visibility policy ---------------------------------------------------------------------

export interface TimelineViewer {
  employeeId: string;
  isOwner: boolean;
  /** Modules the viewer holds `.view` on, at any scope (record scope is applied separately). */
  viewModules: ReadonlySet<Module>;
  sensitive: ReadonlySet<SensitivePermission>;
}

/** Everything the policy needs about one event. */
export interface TimelineEventAccess {
  sensitivity: EventSensitivity;
  module: TimelineModule;
  /** The related record (enquiry, task, note…) is within the viewer's record scope. */
  relatedVisible: boolean;
  /** Private audience from the record's current state (author; for tasks also assignee), or null. */
  privateTo: readonly string[] | null;
}

/**
 * The one timeline visibility rule (owner-approved, D-068). The caller has already loaded the
 * customer within the viewer's `customers.view` scope (404 otherwise).
 */
export function canSeeTimelineEvent(viewer: TimelineViewer, event: TimelineEventAccess): boolean {
  if (event.sensitivity === "COST") return false; // never in Phase 2, owner included
  if (!event.relatedVisible) return false;
  if (viewer.isOwner) return true;
  if (!viewer.viewModules.has("customers") || !viewer.viewModules.has(event.module)) return false;
  if (event.sensitivity === "FINANCIAL" && !viewer.sensitive.has("sensitive.customer_payments")) {
    return false;
  }
  if (event.privateTo !== null && !event.privateTo.includes(viewer.employeeId)) return false;
  return true;
}

/** Registry entry + API-computed facts. Throws if a non-privatable type is given an audience. */
export function timelineAccessFor(
  type: TimelineEventType,
  facts: { relatedVisible: boolean; privateTo: readonly string[] | null },
): TimelineEventAccess {
  const d = TIMELINE_EVENT_REGISTRY[type];
  if (facts.privateTo !== null && !d.privatable) {
    throw new Error(`${type} cannot be private`);
  }
  return {
    sensitivity: d.sensitivity,
    module: d.module,
    relatedVisible: facts.relatedVisible,
    privateTo: facts.privateTo,
  };
}

// ---- Views ---------------------------------------------------------------------------------

/** Customer fields an update can name. Names only: old and new values are never in the timeline. */
export const CUSTOMER_TIMELINE_FIELDS = [
  "type",
  "displayName",
  "email",
  "phones",
  "city",
  "stateCode",
  "country",
  "gstin",
  "source",
  "tags",
] as const;

/** BUSINESS_WORKFLOWS §3. CRM-4-C moves this to enquiries.ts and re-exports it. */
export const ENQUIRY_STATUSES = [
  "NEW",
  "CONTACTED",
  "REQUIREMENTS_CAPTURED",
  "ITINERARY_IN_PROGRESS",
  "QUOTED",
  "NEGOTIATION",
  "WON",
  "LOST",
  "ON_HOLD",
] as const;
const enquiryStatusSchema = z.enum(ENQUIRY_STATUSES);

export const INTERACTION_CHANNELS = [
  "CALL",
  "WHATSAPP",
  "EMAIL",
  "SMS",
  "MEETING",
  "OTHER",
] as const;
export const INTERACTION_DIRECTIONS = ["INBOUND", "OUTBOUND"] as const;
export const NOTE_VISIBILITIES = ["PRIVATE", "RECORD"] as const;

/** Field or section names (CRM-3/4/5 contracts narrow these to enums). */
const fieldNames = (max: number) =>
  z
    .array(z.string().regex(/^[a-z][A-Za-z0-9]{0,39}$/))
    .min(1)
    .max(max);
const excerpt = z.string().max(200);
const longText = z.string().max(500);
const empty = z.strictObject({});
const accessRequest = z.strictObject({ requestId: idSchema, requester: employeeRefSchema });
const traveller = z.strictObject({ travellerId: idSchema, name: z.string().min(1).max(200) });
const note = z.strictObject({
  noteId: idSchema,
  visibility: z.enum(NOTE_VISIBILITIES),
  excerpt,
});
const ownerChange = { from: employeeRefSchema.nullable(), to: employeeRefSchema };

/** Strict `data` view per event type. */
export const TIMELINE_EVENT_DATA = {
  "customer.created": z.strictObject({
    displayName: z.string().min(1),
    type: z.enum(CUSTOMER_TYPES),
  }),
  "customer.updated": z.strictObject({
    changedFields: z.array(z.enum(CUSTOMER_TIMELINE_FIELDS)).min(1),
  }),
  "customer.archived": empty,
  "customer.restored": empty,
  "customer.owner_changed": z.strictObject(ownerChange),
  "customer.access_requested": accessRequest,
  "customer.access_approved": accessRequest,
  "customer.access_rejected": accessRequest,
  "customer.access_cancelled": accessRequest,
  "customer.preferences_updated": z.strictObject({ changedSections: fieldNames(20) }),
  "traveller.added": traveller,
  "traveller.updated": traveller,
  "traveller.removed": traveller,
  "interaction.logged": z.strictObject({
    interactionId: idSchema,
    channel: z.enum(INTERACTION_CHANNELS),
    direction: z.enum(INTERACTION_DIRECTIONS),
    summary: excerpt.nullable(),
  }),
  "note.created": note,
  "note.updated": note,
  "enquiry.created": z.strictObject({ enquiryId: idSchema, status: enquiryStatusSchema }),
  "enquiry.updated": z.strictObject({ enquiryId: idSchema, changedFields: fieldNames(30) }),
  "enquiry.status_changed": z.strictObject({
    enquiryId: idSchema,
    from: enquiryStatusSchema,
    to: enquiryStatusSchema,
    reason: longText.nullable(),
  }),
  "enquiry.owner_changed": z.strictObject({ enquiryId: idSchema, ...ownerChange }),
  "task.created": z.strictObject({
    taskId: idSchema,
    title: z.string().min(1).max(200),
    dueAt: instantSchema.nullable(),
    assignee: employeeRefSchema,
  }),
  "task.updated": z.strictObject({ taskId: idSchema, changedFields: fieldNames(20) }),
  "task.completed": z.strictObject({ taskId: idSchema, outcome: longText.nullable() }),
  "task.reassigned": z.strictObject({ taskId: idSchema, ...ownerChange }),
} as const satisfies Record<TimelineEventType, z.ZodType>;

const envelope = {
  id: idSchema,
  occurredAt: instantSchema,
  /** null for system events. */
  actor: employeeRefSchema.nullable(),
  enquiryId: idSchema.nullable(),
};

function itemSchemaFor<T extends TimelineEventType>(type: T) {
  return z.strictObject({ ...envelope, type: z.literal(type), data: TIMELINE_EVENT_DATA[type] });
}

export type TimelineItem = {
  [T in TimelineEventType]: z.infer<ReturnType<typeof itemSchemaFor<T>>>;
}[TimelineEventType];

/** One timeline row as the staff audience receives it (no sensitivity, payload or entity ids leak). */
export const timelineItemSchema = z.discriminatedUnion(
  "type",
  TIMELINE_EVENT_TYPES.map((t) => itemSchemaFor(t)) as unknown as [
    ReturnType<typeof itemSchemaFor<TimelineEventType>>,
    ...ReturnType<typeof itemSchemaFor<TimelineEventType>>[],
  ],
) as unknown as z.ZodType<TimelineItem>;

/** `cursor` must be one this API issued (`decodeTimelineCursor`), so a bad cursor is a 400 on `cursor`. */
export const timelineQuerySchema = cursorQuerySchema.extend({
  cursor: z
    .string()
    .min(1)
    .max(512)
    .refine((c) => decodeTimelineCursor(c) !== null, { error: "Unknown or malformed cursor" })
    .optional(),
});
export type TimelineQuery = z.infer<typeof timelineQuerySchema>;
export const timelineResultSchema = cursorResultSchema(timelineItemSchema);
export type TimelineResult = z.infer<typeof timelineResultSchema>;

// ---- Keyset cursor -------------------------------------------------------------------------

export interface TimelineKey {
  occurredAt: string;
  id: string;
}

const CURSOR = /^t1_([0-9a-z]{1,11})_([0-9a-f]{32})$/;
const isoMs = (s: string) => (instantSchema.safeParse(s).success ? Date.parse(s) : NaN);

/** Opaque cursor for the last item of a page. Throws on a malformed key (server bug). */
export function encodeTimelineCursor(key: TimelineKey): string {
  const ms = isoMs(key.occurredAt);
  if (!Number.isFinite(ms) || ms < 0 || !idSchema.safeParse(key.id).success) {
    throw new Error("Malformed timeline key");
  }
  return `t1_${ms.toString(36)}_${key.id.toLowerCase().replaceAll("-", "")}`;
}

/** The key a cursor stands for, or null if it is not one this API issued (→ 400). */
export function decodeTimelineCursor(cursor: string): TimelineKey | null {
  const m = CURSOR.exec(cursor);
  const [, base36, h] = m ?? [];
  if (base36 === undefined || h === undefined) return null;
  const ms = parseInt(base36, 36);
  const id = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  const date = new Date(ms);
  if (!Number.isFinite(ms) || Number.isNaN(date.getTime()) || !idSchema.safeParse(id).success) {
    return null;
  }
  return { occurredAt: date.toISOString(), id };
}

/** Sort comparator for timeline order: occurredAt desc, then id desc. */
export function compareTimelineKeys(a: TimelineKey, b: TimelineKey): number {
  const dt = Date.parse(b.occurredAt) - Date.parse(a.occurredAt);
  if (dt !== 0) return dt;
  const x = a.id.toLowerCase();
  const y = b.id.toLowerCase();
  return x === y ? 0 : x > y ? -1 : 1;
}

/** True if `key` comes strictly after `cursor` in timeline order (belongs to the next page). */
export function isAfterCursor(key: TimelineKey, cursor: TimelineKey): boolean {
  return compareTimelineKeys(key, cursor) > 0;
}
