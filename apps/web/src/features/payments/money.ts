import { parseMinor } from "@ghar/contracts";

/**
 * Payment amounts are integer paise strings from the API. Formatting goes through the shared quotation helper
 * (formatPaiseInr, en-IN grouping). This module adds only "is it above zero" on wire values, for show/hide rules.
 */
export { formatPaiseInr } from "@/features/quotations/money";

/** True when a wire amount is above zero. Used for show/hide rules only, never for totals. */
export function isPositivePaise(wire: string): boolean {
  return parseMinor(wire) > 0n;
}
