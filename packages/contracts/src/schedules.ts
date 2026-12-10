/**
 * FIN-002: instalment schedules of a booking (D-080). Orchestrator-owned.
 *
 *   GET /bookings/:id/schedule        [finance.view]  → bookingScheduleSchema (current revision + history)
 *   PUT /bookings/:id/schedule        [finance.edit]  → bookingScheduleSchema (creates the next revision)
 *   GET /finance/instalments/due      [finance.view]  → dueInstalmentsPageSchema (open instalments)
 *
 * Access as for payments (D-079): every route also needs `sensitive.customer_payments` (403 without it);
 * the booking routes need the booking inside the caller's record scope for the route's finance key
 * (identical 404 for missing, foreign and out-of-scope bookings); the due list returns only bookings in the
 * caller's finance.view scope. Booking and customer views carry no schedule field.
 *
 * Schedule (append-only revisions, D-080):
 *   - A booking has no schedule until finance sets one. Each PUT stores a new revision (1, 2, …) with its
 *     instalments; earlier revisions are never changed or deleted and stay visible in `history`. A
 *     revision needs a reason (the first schedule takes none: a reason sent with it is ignored).
 *     `expectedRevision` is the revision the client edited (0 for none): 409 VERSION_CONFLICT when it
 *     is not the current one.
 *   - 1..MAX_INSTALMENTS instalments, each a label, a due date and a positive paise amount, listed in due
 *     date order (same-day instalments allowed). Their sum must equal the booking total (422
 *     `schedule_total_mismatch`). No schedule change on a CANCELLED booking (422 `booking_cancelled`).
 *     A revision identical to the current one is refused (422 `schedule_unchanged`).
 *   - Payments are never allocated by hand (owner decision): the server applies the booking's net received
 *     money (D-079: received − refunded − reversed; pending money never counts) to the current revision's
 *     instalments in order (due date, then seq). For each instalment:
 *       coveredPaise   = min(amountPaise, money left after the earlier instalments)
 *       remainingPaise = amountPaise − coveredPaise
 *       state          = PAID (remaining 0) | PARTIALLY_PAID (0 < covered < amount) | UNPAID (covered 0)
 *       isOverdue      = remaining > 0 and dueDate < today (Asia/Kolkata), never on a CANCELLED booking
 *     Refunds, reversals and revisions simply re-derive this; the schedule total equals the booking total
 *     and net received never exceeds it, so all money received always lands on the schedule.
 *     overduePaise = Σ remaining of overdue instalments; nextDue = the first instalment with remaining > 0
 *     (null when fully paid or CANCELLED).
 *
 * Due list: open instalments (remaining > 0) of the current revision of non-CANCELLED bookings in scope.
 *   filter=overdue: dueDate < today; filter=upcoming: today ≤ dueDate ≤ today + withinDays.
 *   Ordered by dueDate, bookingNumber, seq; opaque cursor. daysOverdue = max(0, today − dueDate).
 *
 * Audit (same transaction; ids, revision numbers and codes only): PAYMENT_SCHEDULE_SET; sensitive reads
 * PAYMENT_SCHEDULE_VIEWED (entity = booking) and INSTALMENTS_DUE_VIEWED (entity = organisation).
 * Reminders (tasks, WhatsApp/email) arrive with CRM-5 and messaging; this milestone has the due list only.
 */
import { z } from "zod";
import { bookingNumberSchema, bookingStatusSchema } from "./booking-status.js";
import { calendarDateSchema, cursorQuerySchema, idSchema, instantSchema } from "./common.js";
import type { CrmRoute } from "./crm.js";
import { employeeRefSchema } from "./customers.js";
import { nonNegativePaiseSchema } from "./money.js";
import { positivePaiseSchema } from "./payments.js";

export const MAX_INSTALMENTS = 24;

export const INSTALMENT_STATES = ["UNPAID", "PARTIALLY_PAID", "PAID"] as const;
export const instalmentStateSchema = z.enum(INSTALMENT_STATES);
export type InstalmentState = z.infer<typeof instalmentStateSchema>;

export const SCHEDULE_BUSINESS_RULE_CODES = [
  "booking_cancelled",
  "schedule_total_mismatch",
  "schedule_unchanged",
] as const;
export type ScheduleBusinessRuleCode = (typeof SCHEDULE_BUSINESS_RULE_CODES)[number];

const label = z.string().trim().min(1).max(60);
const reason = z.string().trim().min(5).max(1000);

// ---- Request ---------------------------------------------------------------------------------------

export const instalmentInputSchema = z.strictObject({
  label,
  dueDate: calendarDateSchema,
  amountPaise: positivePaiseSchema,
});
export type InstalmentInput = z.infer<typeof instalmentInputSchema>;

/** No total, coverage or state from the client; the server checks the sum against the booking total. */
export const setScheduleRequestSchema = z
  .strictObject({
    expectedRevision: z.number().int().min(0),
    instalments: z
      .array(instalmentInputSchema)
      .min(1)
      .max(MAX_INSTALMENTS)
      .refine((xs) => xs.every((x, i) => i === 0 || (xs[i - 1]?.dueDate ?? "") <= x.dueDate), {
        error: "Instalments must be listed in due date order",
      }),
    reason: reason.optional(),
  })
  .refine((r) => r.expectedRevision === 0 || r.reason !== undefined, {
    error: "A reason is required to revise a schedule",
    path: ["reason"],
  });
export type SetScheduleRequest = z.infer<typeof setScheduleRequestSchema>;

// ---- Views -----------------------------------------------------------------------------------------

/** One instalment as it was entered (history). */
export const instalmentSchema = z.strictObject({
  seq: z.number().int().min(1),
  label: z.string(),
  dueDate: calendarDateSchema,
  amountPaise: positivePaiseSchema,
});
export type Instalment = z.infer<typeof instalmentSchema>;

/** An instalment of the current revision with its server-derived coverage. */
export const instalmentViewSchema = instalmentSchema.extend({
  coveredPaise: nonNegativePaiseSchema,
  remainingPaise: nonNegativePaiseSchema,
  state: instalmentStateSchema,
  isOverdue: z.boolean(),
});
export type InstalmentView = z.infer<typeof instalmentViewSchema>;

export const scheduleRevisionSchema = z.strictObject({
  revision: z.number().int().min(1),
  /** Null for the first schedule. */
  reason: z.string().nullable(),
  createdBy: employeeRefSchema,
  createdAt: instantSchema,
  instalments: z.array(instalmentSchema).min(1),
});
export type ScheduleRevision = z.infer<typeof scheduleRevisionSchema>;

export const currentScheduleSchema = scheduleRevisionSchema.extend({
  instalments: z.array(instalmentViewSchema).min(1),
  overduePaise: nonNegativePaiseSchema,
  nextDue: z
    .strictObject({
      seq: z.number().int().min(1),
      label: z.string(),
      dueDate: calendarDateSchema,
      remainingPaise: positivePaiseSchema,
    })
    .nullable(),
});
export type CurrentSchedule = z.infer<typeof currentScheduleSchema>;

export const bookingScheduleSchema = z.strictObject({
  bookingId: idSchema,
  bookingNumber: bookingNumberSchema,
  bookingStatus: bookingStatusSchema,
  /** The server's date in Asia/Kolkata used for `isOverdue`. */
  today: calendarDateSchema,
  totalPaise: nonNegativePaiseSchema,
  /** D-079 net received (received − refunded − reversed). */
  netReceivedPaise: nonNegativePaiseSchema,
  /** Null until a schedule is set. */
  current: currentScheduleSchema.nullable(),
  /** Every revision, newest first (the current one included). */
  history: z.array(scheduleRevisionSchema),
  /** finance.edit over the booking and the booking is not CANCELLED. */
  canEdit: z.boolean(),
});
export type BookingSchedule = z.infer<typeof bookingScheduleSchema>;

// ---- Due list --------------------------------------------------------------------------------------

export const DUE_FILTERS = ["overdue", "upcoming"] as const;
export type DueFilter = (typeof DUE_FILTERS)[number];

export const dueInstalmentsQuerySchema = cursorQuerySchema.extend({
  filter: z.enum(DUE_FILTERS).default("overdue"),
  /** upcoming only: today … today + withinDays. */
  withinDays: z.coerce.number().int().min(1).max(90).default(7),
});
export type DueInstalmentsQuery = z.infer<typeof dueInstalmentsQuerySchema>;

export const dueInstalmentItemSchema = z.strictObject({
  bookingId: idSchema,
  bookingNumber: bookingNumberSchema,
  customerName: z.string(),
  seq: z.number().int().min(1),
  label: z.string(),
  dueDate: calendarDateSchema,
  amountPaise: positivePaiseSchema,
  remainingPaise: positivePaiseSchema,
  state: z.enum(["UNPAID", "PARTIALLY_PAID"]),
  daysOverdue: z.number().int().min(0),
});
export type DueInstalmentItem = z.infer<typeof dueInstalmentItemSchema>;

export const dueInstalmentsPageSchema = z.strictObject({
  today: calendarDateSchema,
  items: z.array(dueInstalmentItemSchema),
  nextCursor: z.string().nullable(),
});
export type DueInstalmentsPage = z.infer<typeof dueInstalmentsPageSchema>;

// ---- Routes ----------------------------------------------------------------------------------------

export const SCHEDULE_ROUTES: readonly CrmRoute[] = Object.freeze([
  { method: "GET", path: "/bookings/:id/schedule", permission: "finance.view" },
  { method: "PUT", path: "/bookings/:id/schedule", permission: "finance.edit" },
  { method: "GET", path: "/finance/instalments/due", permission: "finance.view" },
]);
