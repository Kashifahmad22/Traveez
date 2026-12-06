/**
 * Indian display formats: DD MMM YYYY, times in IST. Formatting only; no time arithmetic here.
 */
const IST = "Asia/Kolkata";

const DATE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: IST,
});

const DATE_TIME_FORMAT = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: IST,
});

const CALENDAR_FORMAT = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** ISO instant → "06 Dec 2026". */
export function formatDate(instant: string): string {
  return DATE_FORMAT.format(new Date(instant));
}

/** ISO instant → "06 Dec 2026, 14:30 IST". */
export function formatDateTime(instant: string): string {
  return `${DATE_TIME_FORMAT.format(new Date(instant))} IST`;
}

/** Calendar date "YYYY-MM-DD" (no time zone) → "06 Dec 2026". */
export function formatCalendarDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  if (year === undefined || month === undefined || day === undefined) return isoDate;
  return CALENDAR_FORMAT.format(new Date(Date.UTC(year, month - 1, day)));
}
