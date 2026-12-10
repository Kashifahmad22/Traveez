/**
 * Calendar-date helpers for payment dates ("YYYY-MM-DD", no time zone). Validation and the IST "today" for
 * defaults and the future-date check only. No date arithmetic.
 */
const IST_PARTS = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Today's calendar date in India (IST), as "YYYY-MM-DD". */
export function todayInIst(now: Date = new Date()): string {
  const parts = IST_PARTS.formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar date such as "2026-12-09"; rejects "2026-02-30" and free text. */
export function isValidCalendarDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}
