/** Text-to-value helpers shared by the itinerary forms. Formatting only: no totals, no money. */

/** "Goa, Gokarna" -> ["Goa", "Gokarna"]. Blank entries are dropped. */
export function splitList(text: string): string[] {
  return text
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "");
}

/** One entry per line ("Breakfast\nAirport transfer"). Blank lines are dropped. */
export function lineList(text: string): string[] {
  return text
    .split("\n")
    .map((part) => part.trim())
    .filter((part) => part !== "");
}

const WHOLE = /^\d+$/;

/** A whole number typed by the user, or undefined when the text is not one. */
export function parseWhole(text: string): number | undefined {
  const trimmed = text.trim();
  return WHOLE.test(trimmed) ? Number(trimmed) : undefined;
}

/** Field name of a zod or API issue path ("nights", "childAges.2"), or "form" when it names no known field. */
export function issueField<F extends string>(path: string, fields: readonly F[]): F | "form" {
  const head = path.split(/[.[\]]/)[0] ?? "";
  return (fields as readonly string[]).includes(head) ? (head as F) : "form";
}
