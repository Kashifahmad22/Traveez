/**
 * FIN-003: automatic payment reminder tasks (D-082). Orchestrator-owned.
 *
 *   GET /settings/payment-reminders  [settings.view] → paymentReminderSettingsSchema
 *   PUT /settings/payment-reminders  [settings.edit] → paymentReminderSettingsSchema (expectedVersion, 409)
 *
 * Reminders are PAYMENT_REMINDER tasks (tasks.ts) that only the server creates, from the current instalment
 * schedule (D-080) of non-cancelled bookings:
 *   BEFORE_DUE: from `daysBefore` days before the due date up to the due date (0 = on the day)
 *   AFTER_DUE:  from `daysAfter` days after the due date, while still unpaid (catches up after downtime)
 * Defaults (owner-approved): 3 days before, 1 day after; null switches a reminder off. One reminder per
 * instalment (seq + due date) and kind, ever. The task is assigned to the booking owner (owner-approved),
 * or to the organisation owner when the booking owner is inactive or lacks `followups.view`. It is linked to
 * the booking and its customer, is never private, has no creator (system) and its title names the
 * instalment label, due date and booking number only: never an amount, so no `sensitive.*` key is needed
 * to read it. Staff complete (outcome optional), cancel or reassign it like any task but cannot edit it.
 *
 * The server closes (CANCELLED, by the system) an open reminder when the booking is cancelled, the
 * instalment leaves the current schedule, it is fully covered by net received money, or (before-due) the
 * overdue reminder's day has come. Planning runs daily (Asia/Kolkata) and after every payment, refund,
 * reversal, schedule or booking-status change of the booking.
 * Audit: PAYMENT_REMINDER_SETTINGS_UPDATED; reminder tasks are audited as TASK_CREATED / TASK_CANCELLED
 * with no actor.
 */
import { z } from "zod";
import { instantSchema } from "./common.js";
import type { CrmRoute } from "./crm.js";

export const PAYMENT_REMINDER_KINDS = ["BEFORE_DUE", "AFTER_DUE"] as const;
export type PaymentReminderKind = (typeof PAYMENT_REMINDER_KINDS)[number];

export const REMINDER_CLOSE_REASONS = [
  "BOOKING_CANCELLED",
  "SCHEDULE_CHANGED",
  "INSTALMENT_PAID",
  "OVERDUE_REMINDER_CREATED",
] as const;
export type ReminderCloseReason = (typeof REMINDER_CLOSE_REASONS)[number];

/** The cancel reason the server writes on a reminder task it closes. */
export const REMINDER_CLOSE_REASON_TEXT: Record<ReminderCloseReason, string> = {
  BOOKING_CANCELLED: "Closed automatically: the booking was cancelled",
  SCHEDULE_CHANGED: "Closed automatically: the instalment schedule changed",
  INSTALMENT_PAID: "Closed automatically: the instalment is paid",
  OVERDUE_REMINDER_CREATED: "Closed automatically: replaced by the overdue reminder",
};

export const REMINDER_DEFAULTS = { daysBefore: 3, daysAfter: 1 } as const;

/** Title of a reminder task: instalment label, due date and booking number; never an amount. */
export function paymentReminderTitle(
  kind: PaymentReminderKind,
  label: string,
  dueDate: string,
  bookingNumber: string,
): string {
  return kind === "BEFORE_DUE"
    ? `Payment reminder: ${label} due ${dueDate} (${bookingNumber})`
    : `Payment overdue: ${label} was due ${dueDate} (${bookingNumber})`;
}

const daysBefore = z.number().int().min(0).max(30).nullable();
const daysAfter = z.number().int().min(1).max(30).nullable();

export const paymentReminderSettingsSchema = z.strictObject({
  daysBefore,
  daysAfter,
  version: z.number().int().min(0),
  updatedAt: instantSchema,
});
export type PaymentReminderSettings = z.infer<typeof paymentReminderSettingsSchema>;

export const updatePaymentReminderSettingsRequestSchema = z.strictObject({
  expectedVersion: z.number().int().min(0),
  daysBefore,
  daysAfter,
});
export type UpdatePaymentReminderSettingsRequest = z.infer<
  typeof updatePaymentReminderSettingsRequestSchema
>;

export const REMINDER_ROUTES: readonly CrmRoute[] = Object.freeze([
  { method: "GET", path: "/settings/payment-reminders", permission: "settings.view" },
  { method: "PUT", path: "/settings/payment-reminders", permission: "settings.edit" },
]);
