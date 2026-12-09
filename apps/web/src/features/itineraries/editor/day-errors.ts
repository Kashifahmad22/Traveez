import { CATALOG_ITEM_NOT_AVAILABLE } from "@ghar/contracts";
import { ITINERARY_UNAVAILABLE_ITEM_MESSAGE } from "../messages";

/**
 * Errors of the day plan, keyed by position: "2" is day 3, "2.1" is item 2 of day 3. A message with no key
 * (formMessage) belongs to the plan as a whole. Positions match the plan that was sent, and the editor clears
 * the map on every change, so a key never points at a different row.
 */
export interface PlanErrors {
  errors: Record<string, string>;
  formMessage?: string | undefined;
}

export interface PlanIssue {
  /** Dot or bracket path: "days.0.items.1.hotelId" or "days[0].items[1].hotelId". */
  path: string;
  code?: string | undefined;
  message: string;
}

/** Position key for a path under days, or undefined when the path is not a day-plan path. */
export function planKeyFor(path: string): string | undefined {
  const segments = path.replace(/\[(\d+)\]/g, ".$1").split(".");
  if (segments[0] !== "days" || !/^\d+$/.test(segments[1] ?? "")) return undefined;
  const day = segments[1] as string;
  if (segments[2] === "items" && /^\d+$/.test(segments[3] ?? "")) return `${day}.${segments[3]}`;
  return day;
}

/** Turns contract and zod issues into position-keyed messages. Known codes use the editor's own copy. */
export function planErrorsFrom(issues: readonly PlanIssue[]): PlanErrors {
  const errors: Record<string, string> = {};
  let formMessage: string | undefined;
  for (const issue of issues) {
    const key = planKeyFor(issue.path);
    const message =
      issue.code === CATALOG_ITEM_NOT_AVAILABLE
        ? ITINERARY_UNAVAILABLE_ITEM_MESSAGE
        : issue.message.includes("NaN")
          ? "Enter a whole number."
          : issue.message;
    if (key === undefined) {
      formMessage ??= message;
    } else {
      errors[key] ??= message;
    }
  }
  return { errors, formMessage };
}
