import {
  CURRENCY_EXPONENTS,
  parseMinor,
  serializeMinor,
  type CurrencyCode,
  type Money,
} from "@ghar/contracts";

/**
 * Money helpers for the quotation screens. Amounts arrive from the API as integer minor-unit strings and
 * are shown exactly as returned; this module never adds, multiplies or rounds them. The only arithmetic is
 * string-to-BigInt conversion of what the user typed, so no float is ever involved.
 */

/** en-IN grouping of a non-negative BigInt: 123456 → "1,23,456". */
function groupIndian(whole: bigint): string {
  const digits = whole.toString(10);
  if (digits.length <= 3) return digits;
  const head = digits.slice(0, -3);
  const tail = digits.slice(-3);
  const groups: string[] = [];
  for (let end = head.length; end > 0; end -= 2) {
    groups.unshift(head.slice(Math.max(0, end - 2), end));
  }
  return `${groups.join(",")},${tail}`;
}

/** Minor-unit string → digits with the currency's decimals, sign kept: "-150050", 2 → "-1,500.50". */
function formatMinorGrouped(wire: string, exponent: number): string {
  const value = parseMinor(wire);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const scale = 10n ** BigInt(exponent);
  const whole = abs / scale;
  const fraction = exponent === 0 ? "" : `.${(abs % scale).toString(10).padStart(exponent, "0")}`;
  return `${negative ? "-" : ""}${groupIndian(whole)}${fraction}`;
}

/** INR paise → "₹1,23,456.00" (negative: "-₹1,234.00"). */
export function formatPaiseInr(wire: string): string {
  const text = formatMinorGrouped(wire, 2);
  return text.startsWith("-") ? `-₹${text.slice(1)}` : `₹${text}`;
}

/** Any money value from the API: INR gets the ₹ sign, other currencies show their code. */
export function formatMoney(money: Money): string {
  const exponent = CURRENCY_EXPONENTS[money.currency];
  if (money.currency === "INR") return formatPaiseInr(money.amountMinor);
  return `${formatMinorGrouped(money.amountMinor, exponent)} ${money.currency}`;
}

/** Minor-unit string → plain input text with no grouping ("150050", 2 → "1500.50"), so it round-trips. */
export function minorToInputText(wire: string, exponent: number): string {
  const value = parseMinor(wire);
  if (exponent === 0) return value.toString(10);
  const scale = 10n ** BigInt(exponent);
  return `${value / scale}.${(value % scale).toString(10).padStart(exponent, "0")}`;
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; message: string };

const AMOUNT_TEXT = /^(?:\d{1,3}(?:,\d{2,3})*|\d+)(?:\.(\d*))?$/;

/**
 * What the user types as an amount in a currency's major unit ("1,500.50", "12", "12,34,567") → integer
 * minor units as a decimal string. Accepts digits, optional grouping commas and at most `exponent` decimals.
 * Rejects signs, exponents ("1e3"), spaces inside the number, and anything with more decimals than the
 * currency has. Returns the wire string exactly as the contract expects ("150050" for "1,500.50").
 */
export function parseAmountToMinor(input: string, exponent = 2): ParseResult<string> {
  const text = input.trim();
  if (text === "") return { ok: false, message: "Enter an amount." };
  const match = AMOUNT_TEXT.exec(text);
  if (!match) {
    return {
      ok: false,
      message: "Enter a plain amount such as 1,500.50, without signs or letters.",
    };
  }
  const fraction = match[1];
  if (fraction !== undefined) {
    if (fraction === "") return { ok: false, message: "Enter digits after the decimal point." };
    if (fraction.length > exponent) {
      return {
        ok: false,
        message:
          exponent === 0
            ? "This currency takes whole units only."
            : `Use at most ${exponent} decimal ${exponent === 1 ? "place" : "places"}.`,
      };
    }
  }
  const digits = text.replace(/,/g, "");
  const [whole = "0", frac = ""] = digits.split(".");
  if (whole.length > 13) return { ok: false, message: "Amount is too large." };
  const scale = 10n ** BigInt(exponent);
  const minor = BigInt(whole) * scale + BigInt(exponent === 0 ? "0" : frac.padEnd(exponent, "0"));
  return { ok: true, value: serializeMinor(minor) };
}

/** INR amount typed in rupees → paise string. */
export function parseRupeesToPaise(input: string): ParseResult<string> {
  return parseAmountToMinor(input, 2);
}

/** Currency-specific parser for a currency code. */
export function parseCurrencyAmount(input: string, currency: CurrencyCode): ParseResult<string> {
  return parseAmountToMinor(input, CURRENCY_EXPONENTS[currency]);
}

/** Percentage typed by the user ("12", "12.5", "12.50") → integer basis points (1% = 100). String-only. */
export function parsePercentToBps(input: string): ParseResult<number> {
  const text = input.trim();
  if (text === "") return { ok: false, message: "Enter a percentage." };
  const match = /^(\d{1,5})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match)
    return { ok: false, message: "Enter a percentage with up to two decimals, such as 12.5." };
  const whole = match[1] ?? "0";
  const fraction = match[2] ?? "";
  const bps = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (bps > 1_000_000) return { ok: false, message: "Markup is too large." };
  return { ok: true, value: bps };
}

/** Integer basis points → percentage text for an input ("1250" → "12.50"). */
export function bpsToPercentInputText(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const fraction = bps % 100;
  return fraction === 0 ? `${whole}` : `${whole}.${String(fraction).padStart(2, "0")}`;
}

/** Basis points as shown: 1800 → "18%", 250 → "2.5%". Display only. */
export function formatBps(bps: number): string {
  return `${bpsToPercentInputText(bps)}%`;
}

/** Quantity typed by the user: whole number from 1 to 1,000,000. */
export function parseQuantity(input: string): ParseResult<number> {
  const text = input.trim();
  if (!/^\d{1,7}$/.test(text)) return { ok: false, message: "Enter a whole number." };
  const value = Number(text);
  if (value < 1 || value > 1_000_000)
    return { ok: false, message: "Quantity must be 1 to 1,000,000." };
  return { ok: true, value };
}
