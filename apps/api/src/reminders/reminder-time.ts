/**
 * When a payment reminder task is due (FIN-003-BE, D-082): 18:00 Asia/Kolkata on a calendar date. India has no
 * daylight saving time, so the fixed +05:30 offset is exact. The date is the instalment's due date for a
 * BEFORE_DUE reminder and the day the reminder is created for an AFTER_DUE one.
 */
export const REMINDER_DUE_HOUR_IST = "18:00:00";

/** The instant (UTC Date) of 18:00 Asia/Kolkata on the YYYY-MM-DD calendar date. */
export function reminderDueAt(date: string): Date {
  return new Date(`${date}T${REMINDER_DUE_HOUR_IST}+05:30`);
}
