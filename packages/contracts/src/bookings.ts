/**
 * BOOK-001: booking conversion (D-078). Orchestrator-owned.
 *
 *   GET   /bookings                 [bookings.view]   → bookingListResultSchema (scoped, newest first)
 *   POST  /bookings                 [bookings.create] → bookingDetailSchema (201): record the customer's
 *                                                       acceptance of one quotation version and convert it
 *   GET   /bookings/:id             [bookings.view]   → bookingDetailSchema
 *   PATCH /bookings/:id             [bookings.edit]   → bookingDetailSchema (operational fields only)
 *   POST  /bookings/:id/status      [bookings.edit]   → bookingDetailSchema (BOOKING_TRANSITIONS)
 *
 * Acceptance (D-021 §5, D-078): internal APPROVED is not customer acceptance, and opening or sharing on
 * WhatsApp proves nothing. An employee records the acceptance explicitly (`customerConfirmed: true`, when,
 * through which channel, optional note) in the same request that creates the booking; both are stored on
 * the booking and never change. Conversion requires, under row locks in one transaction:
 *   - the version is the latest APPROVED version of the quotation (422 `version_not_approved` /
 *     `not_latest_approved`) and is not expired today, Asia/Kolkata (422 `quotation_expired`);
 *   - the acceptance instant is not in the future and not before the version was approved
 *     (422 `acceptance_in_future` / `acceptance_before_approval`, compared to the minute);
 *   - the enquiry and customer are not archived (422 `enquiry_archived`);
 *   - no booking exists for this version (422 `already_converted`) and no live (non-cancelled) booking
 *     exists for the quotation (422 `quotation_has_booking`). The database enforces both (unique version;
 *     partial unique quotation index), so concurrent conversions produce exactly one booking.
 * Nothing is re-priced. The booking stores the version's customer view as it is (`accepted`, built from
 * the version's stored snapshots), its grand total, travel dates and traveller counts. A later revision of
 * the quotation never changes an existing booking (database trigger: those columns are immutable).
 * Conversion also moves the enquiry to WON and a PROSPECT customer to ACTIVE (BUSINESS_WORKFLOWS §2, §5).
 *
 * Access (EMPLOYEE_ACCESS §4): a booking is a scoped record. owner = the quotation's owner, created by =
 * the converting employee, department = the quotation's department, assignees = active BOOKING
 * assignments (`/assignments`, bookings.assign). Every booking route also needs the enquiry visible under
 * enquiries.view; otherwise the identical 404. Conversion needs bookings.create, the quotation visible
 * under quotations.view and the customer under customers.view (404 otherwise).
 *
 * Views: customer-safe content only (the customer view of the accepted version, the acceptance record,
 * operational fields, status history). No supplier cost, rate, margin, markup or payment field exists in
 * any booking view, whoever asks (QUOTATION_SALES_FORBIDDEN_KEY). The selling total, the accepted pricing
 * and the payment terms are commercial: present only in the COMMERCIAL audience (see BOOKING_AUDIENCES).
 * Payments, supplier services, invoices and refunds are later milestones.
 *
 * Every mutation carries `expectedVersion` where the booking exists (409 when stale) and is audited in
 * the same transaction (BOOKING_CREATED, BOOKING_UPDATED, BOOKING_STATUS_CHANGED). History rows are
 * append-only.
 */
import { z } from "zod";
import { bookingPaymentStatusSchema } from "./payment-status.js";
import {
  BOOKING_STATUSES,
  type BookingStatus,
  bookingNumberSchema,
  bookingStatusSchema,
} from "./booking-status.js";
import {
  calendarDateSchema,
  idSchema,
  instantSchema,
  pageQuerySchema,
  pageResultSchema,
} from "./common.js";
import type { CrmRoute } from "./crm.js";
import { employeeRefSchema } from "./customers.js";
import { minorUnitsSchema } from "./money.js";
import { quotationCustomerViewSchema } from "./quotations.js";

export { BOOKING_STATUSES, bookingNumberSchema, bookingStatusSchema, type BookingStatus };

export const BOOKING_TRANSITIONS = Object.freeze({
  PENDING_CONFIRMATION: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
} as const satisfies Record<BookingStatus, readonly BookingStatus[]>);

export function canTransitionBooking(from: BookingStatus, to: BookingStatus): boolean {
  return (BOOKING_TRANSITIONS[from] as readonly BookingStatus[]).includes(to);
}

/** How the customer told us they accept (recorded by the employee; never inferred). */
export const ACCEPTANCE_CHANNELS = [
  "WHATSAPP",
  "PHONE_CALL",
  "EMAIL",
  "IN_PERSON",
  "OTHER",
] as const;
export const acceptanceChannelSchema = z.enum(ACCEPTANCE_CHANNELS);

export const BOOKING_BUSINESS_RULE_CODES = [
  "enquiry_archived",
  "version_not_approved",
  "not_latest_approved",
  "quotation_expired",
  "acceptance_in_future",
  "acceptance_before_approval",
  "already_converted",
  "quotation_has_booking",
  "invalid_transition",
  "booking_closed",
] as const;

const expectedVersion = z.number().int().min(1);
const opsText = z.string().trim().min(1).max(2000);

// ---- Requests --------------------------------------------------------------------------------------

export const bookingAcceptanceInputSchema = z.strictObject({
  /** The employee confirms the customer accepted this exact version. Must be literally true. */
  customerConfirmed: z.literal(true),
  acceptedAt: instantSchema,
  channel: acceptanceChannelSchema,
  note: z.string().trim().min(1).max(1000).optional(),
});

/** Prices, dates and travellers all come from the version on the server, never from the client. */
export const createBookingRequestSchema = z.strictObject({
  quotationId: idSchema,
  versionNo: z.number().int().min(1),
  acceptance: bookingAcceptanceInputSchema,
});
export type CreateBookingRequest = z.infer<typeof createBookingRequestSchema>;

/** Operational fields only; null clears. Status has its own route; trip content needs a new version. */
export const updateBookingRequestSchema = z
  .strictObject({
    expectedVersion,
    arrivalDetails: opsText.nullable().optional(),
    departureDetails: opsText.nullable().optional(),
    operationalNotes: opsText.nullable().optional(),
  })
  .refine(
    (b) =>
      b.arrivalDetails !== undefined ||
      b.departureDetails !== undefined ||
      b.operationalNotes !== undefined,
    { error: "Change at least one field" },
  );
export type UpdateBookingRequest = z.infer<typeof updateBookingRequestSchema>;

export const changeBookingStatusRequestSchema = z
  .strictObject({
    expectedVersion,
    to: bookingStatusSchema,
    reason: z.string().trim().min(5).max(1000).optional(),
  })
  .superRefine((b, ctx) => {
    if (b.to === "CANCELLED" && b.reason === undefined)
      ctx.addIssue({ code: "custom", path: ["reason"], message: "Give the cancellation reason" });
    if (b.to !== "CANCELLED" && b.reason !== undefined)
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: "Only a cancellation takes a reason",
      });
  });
export type ChangeBookingStatusRequest = z.infer<typeof changeBookingStatusRequestSchema>;

export const bookingListQuerySchema = pageQuerySchema.extend({
  status: bookingStatusSchema.optional(),
  enquiryId: idSchema.optional(),
  quotationId: idSchema.optional(),
});
export type BookingListQuery = z.infer<typeof bookingListQuerySchema>;

// ---- Views -----------------------------------------------------------------------------------------

export const bookingTravellersSchema = z.strictObject({
  adults: z.number().int().min(0),
  children: z.number().int().min(0),
  infants: z.number().int().min(0),
});

/**
 * Audiences (D-078 review). Commercial fields (the selling total, the accepted pricing and the payment
 * terms) are deny-by-default: COMMERCIAL only when the caller sees the booking's quotation under
 * quotations.view record scope; everyone else with booking access (e.g. hotel, transport or operations
 * staff) gets OPERATIONAL, where those keys are absent. Chosen by the server, never by the request.
 */
export const BOOKING_AUDIENCES = ["COMMERCIAL", "OPERATIONAL"] as const;
export const bookingAudienceSchema = z.enum(BOOKING_AUDIENCES);
export type BookingAudience = z.infer<typeof bookingAudienceSchema>;

/** Keys that must never appear in an OPERATIONAL booking response (tests scan recursively). */
export const BOOKING_COMMERCIAL_KEY =
  /(paise|pricing|paymentTerms|grandTotal|taxSummary|tcs|price|amount)/i;

const summaryFields = {
  id: idSchema,
  number: bookingNumberSchema,
  status: bookingStatusSchema,
  customerId: idSchema,
  /** The customer's name as printed on the accepted version. */
  customerName: z.string(),
  enquiryId: idSchema,
  quotationId: idSchema,
  quotationNumber: z.string(),
  versionNo: z.number().int().min(1),
  travelStart: calendarDateSchema.nullable(),
  travelEnd: calendarDateSchema.nullable(),
  travellers: bookingTravellersSchema,
  /** AC-15 (D-095): collection status and overdue flag only; no amounts (payment-status.ts). */
  paymentStatus: bookingPaymentStatusSchema,
  createdAt: instantSchema,
  updatedAt: instantSchema,
};

export const bookingCommercialSummarySchema = z.strictObject({
  audience: z.literal("COMMERCIAL"),
  ...summaryFields,
  /** Selling grand total of the accepted version (paise), as accepted. */
  totalPaise: minorUnitsSchema,
});
export const bookingOperationalSummarySchema = z.strictObject({
  audience: z.literal("OPERATIONAL"),
  ...summaryFields,
});
export const bookingSummarySchema = z.discriminatedUnion("audience", [
  bookingCommercialSummarySchema,
  bookingOperationalSummarySchema,
]);
export type BookingSummary = z.infer<typeof bookingSummarySchema>;

export const bookingAcceptanceSchema = z.strictObject({
  acceptedAt: instantSchema,
  channel: acceptanceChannelSchema,
  note: z.string().nullable(),
  recordedBy: employeeRefSchema,
  recordedAt: instantSchema,
});

export const BOOKING_HISTORY_KINDS = ["CREATED", "STATUS_CHANGED", "DETAILS_UPDATED"] as const;
export const bookingHistoryEntrySchema = z.strictObject({
  id: idSchema,
  kind: z.enum(BOOKING_HISTORY_KINDS),
  fromStatus: bookingStatusSchema.nullable(),
  toStatus: bookingStatusSchema.nullable(),
  /** Cancellation reason; null otherwise. */
  reason: z.string().nullable(),
  /** Names of the operational fields changed (DETAILS_UPDATED); never their values. */
  changedFields: z.array(z.string()),
  actor: employeeRefSchema,
  at: instantSchema,
});
export type BookingHistoryEntry = z.infer<typeof bookingHistoryEntrySchema>;

/** The accepted customer view without its commercial parts (pricing, payment terms). */
export const bookingOperationalAcceptedSchema = quotationCustomerViewSchema.omit({
  pricing: true,
  paymentTermsText: true,
});

const detailFields = {
  version: z.number().int().min(1),
  owner: employeeRefSchema,
  acceptance: bookingAcceptanceSchema,
  arrivalDetails: z.string().nullable(),
  departureDetails: z.string().nullable(),
  operationalNotes: z.string().nullable(),
  cancellationReason: z.string().nullable(),
  /** Status moves the caller may make now (empty without bookings.edit scope or when final). */
  allowedTransitions: z.array(bookingStatusSchema),
  /** The caller may PATCH the operational fields now. */
  canEdit: z.boolean(),
  /** Oldest first. */
  history: z.array(bookingHistoryEntrySchema),
};

export const bookingCommercialDetailSchema = bookingCommercialSummarySchema.extend({
  ...detailFields,
  /** Customer view of the accepted version, frozen at conversion. */
  accepted: quotationCustomerViewSchema,
});
export const bookingOperationalDetailSchema = bookingOperationalSummarySchema.extend({
  ...detailFields,
  /** The frozen customer view without pricing and payment terms. */
  accepted: bookingOperationalAcceptedSchema,
});
export const bookingDetailSchema = z.discriminatedUnion("audience", [
  bookingCommercialDetailSchema,
  bookingOperationalDetailSchema,
]);
export type BookingDetail = z.infer<typeof bookingDetailSchema>;

export const bookingListResultSchema = pageResultSchema(bookingSummarySchema);
export type BookingListResult = z.infer<typeof bookingListResultSchema>;

// ---- Routes ----------------------------------------------------------------------------------------

export const BOOKING_ROUTES: readonly CrmRoute[] = Object.freeze([
  { method: "GET", path: "/bookings", permission: "bookings.view" },
  { method: "POST", path: "/bookings", permission: "bookings.create" },
  { method: "GET", path: "/bookings/:id", permission: "bookings.view" },
  { method: "PATCH", path: "/bookings/:id", permission: "bookings.edit" },
  { method: "POST", path: "/bookings/:id/status", permission: "bookings.edit" },
]);
