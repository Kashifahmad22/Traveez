/**
 * Asia/Kolkata has no daylight saving time, so IST is a fixed +05:30 offset. These helpers only move between a
 * typed IST calendar date and time ("YYYY-MM-DD" and "HH:mm") and the UTC instant the API stores. They never
 * use the browser's zone, so a due time means the same instant on every machine.
 */
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Default time for a due date when the user picks a date without a time. */
export const DEFAULT_DUE_TIME = "10:00";

/**
 * IST calendar date and time to the UTC instant (ISO 8601 with Z), or undefined for a malformed or
 * impossible date (for example 31 Feb). Example: 2026-12-11 10:00 IST → 2026-12-11T04:30:00.000Z.
 */
export function istToInstant(date: string, time: string): string | undefined {
  const d = DATE_PATTERN.exec(date);
  const t = TIME_PATTERN.exec(time);
  if (!d || !t) return undefined;
  const year = Number(d[1]);
  const month = Number(d[2]);
  const day = Number(d[3]);
  const hour = Number(t[1]);
  const minute = Number(t[2]);
  const utcMs = Date.UTC(year, month - 1, day, hour, minute);
  // The wall-clock date as UTC components: an impossible date rolls over here.
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return undefined;
  }
  return new Date(utcMs - IST_OFFSET_MS).toISOString();
}

/** UTC instant to its IST calendar date and time, for prefilling an input from a stored instant. */
export function instantToIst(instant: string): { date: string; time: string } {
  const iso = new Date(new Date(instant).getTime() + IST_OFFSET_MS).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

/** The IST calendar date of "now", as "YYYY-MM-DD". */
export function todayIst(now: Date = new Date()): string {
  return instantToIst(now.toISOString()).date;
}

/** Two instants name the same moment (the API may format milliseconds differently). */
export function sameInstant(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  return new Date(a).getTime() === new Date(b).getTime();
}
