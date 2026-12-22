const IST_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Today's calendar date in IST as "YYYY-MM-DD" (the business day the server also uses). */
export function todayIst(now: Date = new Date()): string {
  return IST_DAY.format(now);
}

/** Adds whole days to a calendar date "YYYY-MM-DD" with UTC arithmetic (no time zone or DST effects). */
export function addDays(isoDate: string, days: number): string {
  const ms = Date.parse(`${isoDate}T00:00:00Z`) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}
