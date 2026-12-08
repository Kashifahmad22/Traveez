import { formatCalendarDate } from "@/lib/format-date";

/** Display text for trip facts. Formatting only: nothing here computes a date, night or traveller total. */

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "06 Dec 2026 – 10 Dec 2026 (4 nights)", "From 06 Dec 2026", "4 nights" or "Dates not set". */
export function tripDatesText(trip: {
  travelStart: string | null;
  travelEnd: string | null;
  nights: number | null;
}): string {
  const nights = trip.nights === null ? "" : ` (${plural(trip.nights, "night", "nights")})`;
  if (trip.travelStart && trip.travelEnd) {
    return `${formatCalendarDate(trip.travelStart)} – ${formatCalendarDate(trip.travelEnd)}${nights}`;
  }
  if (trip.travelStart) return `From ${formatCalendarDate(trip.travelStart)}${nights}`;
  if (trip.nights !== null) return plural(trip.nights, "night", "nights");
  return "Dates not set";
}

/** "2 adults, 1 child, 1 infant". Children are the entries of childAges. */
export function travellersText(pax: {
  adults: number;
  childAges: readonly number[];
  infants: number;
}): string {
  const parts = [plural(pax.adults, "adult", "adults")];
  if (pax.childAges.length > 0) parts.push(plural(pax.childAges.length, "child", "children"));
  if (pax.infants > 0) parts.push(plural(pax.infants, "infant", "infants"));
  return parts.join(", ");
}

export function destinationsText(destinations: readonly string[]): string {
  return destinations.length > 0 ? destinations.join(", ") : "—";
}
