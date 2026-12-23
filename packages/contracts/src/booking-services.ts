/**
 * BOOK-002: supplier confirmations for a booking (D-090). Orchestrator-owned.
 *
 *   GET   /bookings/:id/services                     [operations.view]   → bookingServiceListSchema
 *   POST  /bookings/:id/services                     [operations.create] → bookingServiceSchema (201)
 *   PATCH /bookings/:id/services/:serviceId          [operations.edit]   → bookingServiceSchema
 *   POST  /bookings/:id/services/:serviceId/status   [operations.edit]   → bookingServiceSchema
 *
 * A booking service is one thing ops must arrange with a supplier: a hotel stay, a vehicle, an activity,
 * a flight or another service. Conversion (POST /bookings) creates one PENDING service per line of the
 * accepted version, in line order, except the agency's SERVICE_FEE lines (`servicesFromQuotationLines`);
 * a migration does the same once for bookings converted before BOOK-002. Ops can add a service by hand.
 * Services are never deleted: a service no longer needed is CANCELLED.
 *
 * Lifecycle (`BOOKING_SERVICE_TRANSITIONS`): PENDING → REQUESTED → CONFIRMED / WAITLISTED / FAILED;
 * WAITLISTED → CONFIRMED / FAILED; FAILED → REQUESTED (try again); any open state → CANCELLED.
 * CONFIRMED needs the supplier's confirmation reference; FAILED and CANCELLED need a reason. Every move is
 * kept as an append-only history row. A wrong move → 422 `invalid_transition`; editing a CANCELLED
 * service → 422 `service_cancelled`; any write while the booking is COMPLETED or CANCELLED → 422
 * `booking_closed`. The booking's own status is still set by hand (D-078); the list's `summary` shows
 * how many services are confirmed.
 *
 * Supplier: optional, set with PATCH. It must be an active supplier of the organisation (422
 * `supplier_not_available`) in the family that serves the category (`bookingServiceCategoryFamily`,
 * else 422 `supplier_category_mismatch`), and visible to the caller under that family's `<module>.view`
 * (hotels / transport / suppliers, record scope; otherwise also `supplier_not_available`). Views show
 * only the supplier's id, name and category, never contacts, rates or bank details; a supplier the caller
 * cannot see under that family's view key shows as `supplier: null`, except to holders of
 * `sensitive.supplier_payments` (payables staff bill that supplier, FIN-008).
 *
 * Access: every route needs the booking visible under bookings.view (scoped; EMPLOYEE_ACCESS §4) and the
 * route's operations key; a missing, foreign or out-of-scope booking or service → identical 404.
 * `allowedTransitions`, `canEdit` and `canAdd` reflect the caller's keys and the booking's state.
 * Responses never carry a cost, rate, margin, price, tax or payment field (BOOKING_SERVICE_FORBIDDEN_KEY;
 * the line's selling amounts stay on the quotation). Writes carry `expectedVersion` (409 when stale) and
 * are audited in the same transaction (BOOKING_SERVICE_*; changed field names, statuses and the
 * reference, never notes).
 */
import { z } from "zod";
import { calendarDateSchema, idSchema, instantSchema } from "./common.js";
import type { CrmRoute } from "./crm.js";
import { employeeRefSchema } from "./customers.js";
import { type SupplierFamily, supplierCategorySchema } from "./suppliers.js";

export const BOOKING_SERVICE_STATUSES = [
  "PENDING",
  "REQUESTED",
  "CONFIRMED",
  "WAITLISTED",
  "FAILED",
  "CANCELLED",
] as const;
export const bookingServiceStatusSchema = z.enum(BOOKING_SERVICE_STATUSES);
export type BookingServiceStatus = z.infer<typeof bookingServiceStatusSchema>;

export const BOOKING_SERVICE_CATEGORIES = [
  "HOTEL",
  "TRANSPORT",
  "ACTIVITY",
  "FLIGHT",
  "OTHER",
] as const;
export const bookingServiceCategorySchema = z.enum(BOOKING_SERVICE_CATEGORIES);
export type BookingServiceCategory = z.infer<typeof bookingServiceCategorySchema>;

export const BOOKING_SERVICE_SOURCES = ["QUOTATION", "MANUAL"] as const;

export const BOOKING_SERVICE_TRANSITIONS = {
  PENDING: ["REQUESTED", "CANCELLED"],
  REQUESTED: ["CONFIRMED", "WAITLISTED", "FAILED", "CANCELLED"],
  WAITLISTED: ["CONFIRMED", "FAILED", "CANCELLED"],
  FAILED: ["REQUESTED", "CANCELLED"],
  CONFIRMED: ["CANCELLED"],
  CANCELLED: [],
} as const satisfies Record<BookingServiceStatus, readonly BookingServiceStatus[]>;

export function canMoveBookingService(
  from: BookingServiceStatus,
  to: BookingServiceStatus,
): boolean {
  return (BOOKING_SERVICE_TRANSITIONS[from] as readonly BookingServiceStatus[]).includes(to);
}

export const BOOKING_SERVICE_BUSINESS_RULE_CODES = [
  "booking_closed",
  "invalid_transition",
  "service_cancelled",
  "supplier_not_available",
  "supplier_category_mismatch",
] as const;

/** Keys that must never appear in a booking service response (tests scan recursively). */
export const BOOKING_SERVICE_FORBIDDEN_KEY =
  /(cost|rate|margin|markup|price|paise|minor|amount|tax|gst|payment|bank|contact|phone|email)/i;

/** The supplier family whose suppliers can serve a service category. */
export function bookingServiceCategoryFamily(category: BookingServiceCategory): SupplierFamily {
  if (category === "HOTEL") return "hotel";
  if (category === "TRANSPORT") return "transport";
  return "other";
}

/** One PENDING service per supplier line of the accepted version, in line order (SERVICE_FEE skipped). */
export function servicesFromQuotationLines(
  lines: readonly { sortOrder: number; category: string; description: string; quantity: number }[],
): { lineNo: number; category: BookingServiceCategory; description: string; quantity: number }[] {
  return [...lines]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .filter((l): l is typeof l & { category: BookingServiceCategory } =>
      (BOOKING_SERVICE_CATEGORIES as readonly string[]).includes(l.category),
    )
    .map((l) => ({
      lineNo: l.sortOrder,
      category: l.category,
      description: l.description,
      quantity: l.quantity,
    }));
}

const expectedVersion = z.number().int().min(1);
const reason = z.string().trim().min(5).max(500);
const notes = z.string().trim().min(1).max(2000);

// ---- Requests --------------------------------------------------------------------------------

export const createBookingServiceRequestSchema = z.strictObject({
  category: bookingServiceCategorySchema,
  description: z.string().trim().min(1).max(300),
  quantity: z.number().int().min(1).max(999),
});
export type CreateBookingServiceRequest = z.infer<typeof createBookingServiceRequestSchema>;

export const updateBookingServiceRequestSchema = z
  .strictObject({
    expectedVersion,
    supplierId: idSchema.nullable().optional(),
    serviceStart: calendarDateSchema.nullable().optional(),
    serviceEnd: calendarDateSchema.nullable().optional(),
    notes: notes.nullable().optional(),
  })
  .refine((b) => Object.keys(b).some((k) => k !== "expectedVersion"), {
    error: "Change at least one field",
  })
  .refine((b) => !b.serviceStart || !b.serviceEnd || b.serviceEnd >= b.serviceStart, {
    path: ["serviceEnd"],
    error: "Ends before it starts",
  });
export type UpdateBookingServiceRequest = z.infer<typeof updateBookingServiceRequestSchema>;

export const changeBookingServiceStatusRequestSchema = z
  .strictObject({
    expectedVersion,
    status: z.enum(["REQUESTED", "CONFIRMED", "WAITLISTED", "FAILED", "CANCELLED"]),
    confirmationRef: z.string().trim().min(1).max(100).optional(),
    reason: reason.optional(),
  })
  .superRefine((b, ctx) => {
    if (b.status === "CONFIRMED" && !b.confirmationRef)
      ctx.addIssue({ code: "custom", path: ["confirmationRef"], message: "Required to confirm" });
    if ((b.status === "FAILED" || b.status === "CANCELLED") && !b.reason)
      ctx.addIssue({ code: "custom", path: ["reason"], message: "Required" });
  });
export type ChangeBookingServiceStatusRequest = z.infer<
  typeof changeBookingServiceStatusRequestSchema
>;

// ---- Responses -------------------------------------------------------------------------------

export const bookingServiceSupplierSchema = z.strictObject({
  supplierId: idSchema,
  name: z.string(),
  category: supplierCategorySchema,
});

export const bookingServiceHistoryEntrySchema = z.strictObject({
  id: idSchema,
  /** Null for the row written when the service was created. */
  fromStatus: bookingServiceStatusSchema.nullable(),
  toStatus: bookingServiceStatusSchema,
  confirmationRef: z.string().nullable(),
  reason: z.string().nullable(),
  actor: employeeRefSchema,
  at: instantSchema,
});

export const bookingServiceSchema = z.strictObject({
  id: idSchema,
  /** The accepted version's line position, 1-based (QUOTATION), or the next free number (MANUAL). */
  lineNo: z.number().int().min(1),
  source: z.enum(BOOKING_SERVICE_SOURCES),
  category: bookingServiceCategorySchema,
  description: z.string(),
  quantity: z.number().int().min(1),
  status: bookingServiceStatusSchema,
  /** The latest confirmation reference; kept after a later cancellation. */
  confirmationRef: z.string().nullable(),
  supplier: bookingServiceSupplierSchema.nullable(),
  serviceStart: calendarDateSchema.nullable(),
  serviceEnd: calendarDateSchema.nullable(),
  notes: z.string().nullable(),
  version: z.number().int().min(1),
  /** Moves the caller may make now (empty without operations.edit or when the booking is closed). */
  allowedTransitions: z.array(bookingServiceStatusSchema),
  /** The caller may PATCH this service now. */
  canEdit: z.boolean(),
  /** Oldest first. */
  history: z.array(bookingServiceHistoryEntrySchema),
  updatedAt: instantSchema,
});
export type BookingService = z.infer<typeof bookingServiceSchema>;

export const bookingServiceSummarySchema = z.strictObject({
  total: z.number().int().min(0),
  /** PENDING or REQUESTED. */
  open: z.number().int().min(0),
  confirmed: z.number().int().min(0),
  waitlisted: z.number().int().min(0),
  failed: z.number().int().min(0),
  cancelled: z.number().int().min(0),
});

/** Ordered by lineNo. */
export const bookingServiceListSchema = z.strictObject({
  bookingId: idSchema,
  services: z.array(bookingServiceSchema),
  summary: bookingServiceSummarySchema,
  /** The caller may add a service now (operations.create and the booking open). */
  canAdd: z.boolean(),
});
export type BookingServiceList = z.infer<typeof bookingServiceListSchema>;

// ---- Routes ----------------------------------------------------------------------------------

export const BOOKING_SERVICE_ROUTES: readonly CrmRoute[] = Object.freeze([
  { method: "GET", path: "/bookings/:id/services", permission: "operations.view" },
  { method: "POST", path: "/bookings/:id/services", permission: "operations.create" },
  { method: "PATCH", path: "/bookings/:id/services/:serviceId", permission: "operations.edit" },
  {
    method: "POST",
    path: "/bookings/:id/services/:serviceId/status",
    permission: "operations.edit",
  },
]);
