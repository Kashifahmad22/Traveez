import {
  updatePaymentReminderSettingsRequestSchema,
  type UpdatePaymentReminderSettingsRequest,
} from "@ghar/contracts";

/**
 * Select options for the two reminder windows. The bounds are the contract's (0..30 before, 1..30 after);
 * "off" maps to null, which switches that reminder off. Pure: no server rule is repeated here beyond the bounds.
 */
export const REMINDER_OFF = "off";
export const DAYS_BEFORE_MIN = 0;
export const DAYS_BEFORE_MAX = 30;
export const DAYS_AFTER_MIN = 1;
export const DAYS_AFTER_MAX = 30;

export interface ReminderOption {
  value: string;
  label: string;
}

function range(min: number, max: number): number[] {
  return Array.from({ length: max - min + 1 }, (_, i) => min + i);
}

export function daysBeforeLabel(days: number | null): string {
  if (days === null) return "Off (no reminder before the due date)";
  if (days === 0) return "On the due date";
  return days === 1 ? "1 day before the due date" : `${days} days before the due date`;
}

export function daysAfterLabel(days: number | null): string {
  if (days === null) return "Off (no overdue reminder)";
  return days === 1 ? "1 day after the due date" : `${days} days after the due date`;
}

export const DAYS_BEFORE_OPTIONS: readonly ReminderOption[] = [
  { value: REMINDER_OFF, label: daysBeforeLabel(null) },
  ...range(DAYS_BEFORE_MIN, DAYS_BEFORE_MAX).map((days) => ({
    value: String(days),
    label: daysBeforeLabel(days),
  })),
];

export const DAYS_AFTER_OPTIONS: readonly ReminderOption[] = [
  { value: REMINDER_OFF, label: daysAfterLabel(null) },
  ...range(DAYS_AFTER_MIN, DAYS_AFTER_MAX).map((days) => ({
    value: String(days),
    label: daysAfterLabel(days),
  })),
];

/** Select value to contract value: "off" becomes null, a number string becomes its number. */
export function toDays(value: string): number | null {
  return value === REMINDER_OFF ? null : Number(value);
}

/** Contract value to select value. */
export function fromDays(days: number | null): string {
  return days === null ? REMINDER_OFF : String(days);
}

export interface ReminderFormValues {
  daysBefore: string;
  daysAfter: string;
}

/**
 * Builds the PUT body from the form. Returns the first contract issue (out-of-range or non-integer) as a
 * message, so the form never sends a value the server would refuse.
 */
export function buildReminderRequest(
  values: ReminderFormValues,
  expectedVersion: number,
): { body: UpdatePaymentReminderSettingsRequest } | { issue: string } {
  const parsed = updatePaymentReminderSettingsRequestSchema.safeParse({
    expectedVersion,
    daysBefore: toDays(values.daysBefore),
    daysAfter: toDays(values.daysAfter),
  });
  if (parsed.success) return { body: parsed.data };
  const first = parsed.error.issues[0];
  return {
    issue:
      first?.path[0] === "daysAfter"
        ? `Choose Off or a whole number of days from ${DAYS_AFTER_MIN} to ${DAYS_AFTER_MAX}.`
        : `Choose Off or a whole number of days from ${DAYS_BEFORE_MIN} to ${DAYS_BEFORE_MAX}.`,
  };
}
