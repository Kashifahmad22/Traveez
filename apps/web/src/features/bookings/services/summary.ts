import type { BookingServiceList } from "@ghar/contracts";
import { formatCalendarDate } from "@/lib/format-date";

/**
 * The one-line summary, e.g. "2 of 3 confirmed · 1 open". Cancelled services leave the denominator. The counts are
 * the API's; subtracting cancelled from total is the only arithmetic.
 */
export function serviceSummaryLine(summary: BookingServiceList["summary"]): string {
  const active = summary.total - summary.cancelled;
  if (active === 0) return "No active services";
  const parts = [`${summary.confirmed} of ${active} confirmed`, `${summary.open} open`];
  if (summary.waitlisted > 0) parts.push(`${summary.waitlisted} waitlisted`);
  if (summary.failed > 0) parts.push(`${summary.failed} failed`);
  return parts.join(" · ");
}

/** Service dates as "20 Dec 2026 to 23 Dec 2026", with one side when only one is set. */
export function serviceDatesText(start: string | null, end: string | null): string | undefined {
  if (start && end) return `${formatCalendarDate(start)} to ${formatCalendarDate(end)}`;
  if (start) return `From ${formatCalendarDate(start)}`;
  if (end) return `Until ${formatCalendarDate(end)}`;
  return undefined;
}
