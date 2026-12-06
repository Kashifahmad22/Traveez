/**
 * Money wire contracts (D-022, D-033).
 *
 * - INR amounts are integer **paise**; foreign amounts are integer minor units of their currency.
 * - On the wire (JSON) every amount is a **decimal integer string**, e.g. "6000000" = ₹60,000.00.
 *   Strings avoid JS number precision limits and make accidental float maths a type error.
 * - Rates (tax, markup, discount, FX buffer) are integer **basis points**: 1% = 100, 18% = 1800.
 * - FX rates are decimal strings with up to 8 fractional digits (INR per 1 unit of foreign currency).
 *
 * Arithmetic lives in @ghar/money (ORC-003). This module only defines formats and conversions
 * between wire strings and bigint. There is deliberately no conversion to/from `number`.
 */
import { z } from "zod";

/** Max 19 digits keeps values inside signed 64-bit (Postgres BIGINT). */
const INTEGER_STRING = /^-?(0|[1-9][0-9]{0,18})$/;
const NON_NEGATIVE_INTEGER_STRING = /^(0|[1-9][0-9]{0,18})$/;
const INT64_MAX = 9_223_372_036_854_775_807n;
const INT64_MIN = -9_223_372_036_854_775_808n;

/**
 * Range check. Zod 4 runs refinements even after a failed regex check, so this must be
 * safe on any string: invalid formats are reported by the regex, not thrown here.
 */
function inInt64(v: string): boolean {
  if (!INTEGER_STRING.test(v)) return true;
  const b = BigInt(v);
  return b <= INT64_MAX && b >= INT64_MIN;
}

/** Signed minor-unit amount as a string (refunds, adjustments, reversals may be negative in reports). */
export const minorUnitsSchema = z
  .string()
  .regex(INTEGER_STRING, { error: "Amount must be an integer string in minor units" })
  .refine(inInt64, { error: "Amount out of range" });

/** Non-negative minor-unit amount (prices, costs, payments; direction is carried by a separate field). */
export const nonNegativeMinorUnitsSchema = z
  .string()
  .regex(NON_NEGATIVE_INTEGER_STRING, {
    error: "Amount must be a non-negative integer string in minor units",
  })
  .refine(inInt64, { error: "Amount out of range" });

/** INR amount in paise (string). Use for every `…Paise` field. */
export const paiseSchema = minorUnitsSchema;
export const nonNegativePaiseSchema = nonNegativeMinorUnitsSchema;

/**
 * Supported currency codes and their ISO-4217 minor-unit exponents.
 * Extend this list (orchestrator-owned) when the agency starts dealing in a new currency.
 */
export const CURRENCY_EXPONENTS = {
  INR: 2,
  USD: 2,
  EUR: 2,
  GBP: 2,
  AED: 2,
  THB: 2,
  SGD: 2,
  MYR: 2,
  IDR: 2,
  LKR: 2,
  NPR: 2,
  BTN: 2,
  MVR: 2,
  VND: 0,
  JPY: 0,
  CHF: 2,
  AUD: 2,
  NZD: 2,
  CAD: 2,
  HKD: 2,
  TRY: 2,
  EGP: 2,
  ZAR: 2,
  KES: 2,
  SAR: 2,
  QAR: 2,
  OMR: 3,
  KWD: 3,
  BHD: 3,
} as const;
export type CurrencyCode = keyof typeof CURRENCY_EXPONENTS;
export const CURRENCY_CODES = Object.keys(CURRENCY_EXPONENTS) as CurrencyCode[];
export const currencyCodeSchema = z.enum(CURRENCY_CODES as [CurrencyCode, ...CurrencyCode[]]);

export function currencyExponent(code: CurrencyCode): number {
  return CURRENCY_EXPONENTS[code];
}

/** A foreign (or INR) amount: currency + minor units string. */
export const moneySchema = z.strictObject({
  currency: currencyCodeSchema,
  amountMinor: minorUnitsSchema,
});
export type Money = z.infer<typeof moneySchema>;

/** Integer basis points. Default bounds 0..100_000 (0%..1000%) cover tax, markup, discount, buffers. */
export const bpsSchema = z
  .number()
  .int({ error: "Basis points must be an integer" })
  .min(0)
  .max(100_000);
/** Tax/percentage rate that can never exceed 100%. */
export const percentBpsSchema = z.number().int().min(0).max(10_000);

/** FX rate: INR per 1 unit of foreign currency, positive decimal string, up to 8 fraction digits. */
export const fxRateSchema = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,9})(\.[0-9]{1,8})?$/, {
    error: "FX rate must be a decimal string with up to 8 fractional digits",
  })
  .refine((v) => /[1-9]/.test(v), { error: "FX rate must be greater than zero" });

/** Snapshot of the exchange rate used for a line/quotation. Historical values are never recomputed. */
export const fxSnapshotSchema = z.strictObject({
  currency: currencyCodeSchema,
  rateToInr: fxRateSchema,
  rateDate: z.iso.date(),
  source: z.enum(["MANUAL", "RBI_REF", "PROVIDER"]),
  /** Agency buffer on top of the rate, 0–100% (conversion rejects anything larger). */
  bufferBps: percentBpsSchema,
});
export type FxSnapshot = z.infer<typeof fxSnapshotSchema>;

// ---- Wire <-> bigint conversion (no number conversion on purpose) --------------------------

/** Serialize a bigint amount for JSON. */
export function serializeMinor(amount: bigint): string {
  if (amount > INT64_MAX || amount < INT64_MIN) throw new RangeError("Amount out of int64 range");
  return amount.toString(10);
}

/** Parse a wire amount into bigint, validating the format. Throws on invalid input. */
export function parseMinor(wire: string): bigint {
  return BigInt(minorUnitsSchema.parse(wire));
}

export const serializePaise = serializeMinor;
export const parsePaise = parseMinor;
