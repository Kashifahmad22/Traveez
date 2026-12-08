import { parsePaise, serializePaise } from "@ghar/contracts";

/**
 * Budget conversion for the enquiry form. The API stores and returns integer paise as strings; the form
 * shows rupees. Conversion is string and BigInt arithmetic only (no floats), and the result goes through
 * the contract's serializePaise. The web app never adds, multiplies or totals money.
 */

/** Up to 13 integer digits and at most two decimals; Indian grouping commas are allowed. */
const RUPEES_INPUT = /^\d{1,13}(\.\d{1,2})?$/;

export type RupeesParse = { ok: true; paise: string } | { ok: false; message: string };

/** "1,23,456.5" → { ok, paise: "12345650" }. Empty input is the caller's "no budget" case. */
export function rupeesToPaise(input: string): RupeesParse {
  const text = input.replace(/[,\s]/g, "");
  if (!RUPEES_INPUT.test(text)) {
    return { ok: false, message: "Enter the budget in rupees, for example 1,25,000 or 1250.50." };
  }
  const [whole = "0", fraction = ""] = text.split(".");
  const paise = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  return { ok: true, paise: serializePaise(paise) };
}

/** Wire paise → plain rupee text for an input box ("125000.00"). No grouping, so it round-trips. */
export function paiseToRupeesInput(wire: string): string {
  const paise = parsePaise(wire);
  return `${paise / 100n}.${(paise % 100n).toString().padStart(2, "0")}`;
}

/** Wire paise → display text with en-IN grouping, e.g. "₹1,23,456.00". */
export function formatPaiseInr(wire: string): string {
  const paise = parsePaise(wire);
  const rupees = new Intl.NumberFormat("en-IN").format(paise / 100n);
  return `₹${rupees}.${(paise % 100n).toString().padStart(2, "0")}`;
}
