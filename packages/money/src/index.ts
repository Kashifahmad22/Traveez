// @ghar/money — integer minor-unit money arithmetic (ORC-005, D-022, D-054).
//
// Every amount is a bigint in the currency's minor unit (paise for INR). Rates are integer basis
// points (1% = 100 bps) or fixed-point FX rates scaled by 10^8. There is no floating-point
// arithmetic anywhere in this module: every division goes through `divRound`, which rounds half
// away from zero, and every result that can be stored is checked against the int64 range.

export const MONEY_VERSION = "1.0.0" as const;

export const INT64_MAX = 2n ** 63n - 1n;
export const INT64_MIN = -(2n ** 63n);
/** 100% in basis points. */
export const BPS_DENOMINATOR = 10_000n;
/** FX rates carry 8 fractional digits (Decimal(18,8) in PostgreSQL). */
export const RATE_DECIMALS = 8;
export const RATE_SCALE = 10n ** BigInt(RATE_DECIMALS);
/** The only rounding mode the engine uses (D-054). Recorded in every calculation snapshot. */
export const ROUNDING_MODE = "HALF_AWAY_FROM_ZERO" as const;

export type MoneyErrorCode =
  | "amount_out_of_range"
  | "invalid_amount"
  | "invalid_rate"
  | "invalid_bps"
  | "invalid_exponent"
  | "invalid_weights"
  | "division_by_zero";

export class MoneyError extends Error {
  constructor(
    readonly code: MoneyErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "MoneyError";
  }
}

/** Throws unless `v` fits a signed 64-bit integer (PostgreSQL BIGINT). Returns `v`. */
export function assertInt64(v: bigint): bigint {
  if (v > INT64_MAX || v < INT64_MIN) {
    throw new MoneyError("amount_out_of_range", "Amount outside the signed 64-bit range");
  }
  return v;
}

const INTEGER = /^-?(0|[1-9][0-9]*)$/;

/** Parses a wire amount ("12345", "-50") into bigint minor units. Rejects "-0", "01", "1.0", "". */
export function parseMinor(wire: string): bigint {
  if (!INTEGER.test(wire) || wire === "-0") {
    throw new MoneyError("invalid_amount", "Amount must be an integer string in minor units");
  }
  return assertInt64(BigInt(wire));
}

/** Serialises minor units for the wire (always an integer string). */
export function toMinorString(v: bigint): string {
  return assertInt64(v).toString();
}

/**
 * n / d rounded half away from zero: 2.5 → 3, −2.5 → −3, 2.4999 → 2.
 * This is the single rounding primitive of the whole engine.
 */
export function divRound(n: bigint, d: bigint): bigint {
  if (d === 0n) throw new MoneyError("division_by_zero", "Division by zero");
  const negative = n < 0n !== d < 0n;
  const a = n < 0n ? -n : n;
  const b = d < 0n ? -d : d;
  let q = a / b;
  if ((a % b) * 2n >= b) q += 1n;
  return negative ? -q : q;
}

function toBps(bps: number | bigint, max: bigint): bigint {
  if (typeof bps === "number" && !Number.isSafeInteger(bps)) {
    throw new MoneyError("invalid_bps", "Basis points must be an integer");
  }
  const b = BigInt(bps);
  if (b < 0n || b > max) throw new MoneyError("invalid_bps", "Basis points out of range");
  return b;
}

/** amount × bps / 10 000, rounded once. bps in 0..1 000 000 (0%..10 000%). */
export function applyBps(amount: bigint, bps: number | bigint): bigint {
  return assertInt64(divRound(amount * toBps(bps, 1_000_000n), BPS_DENOMINATOR));
}

/** part / whole in basis points (rounded), or null when whole is zero (ratio undefined). */
export function ratioBps(part: bigint, whole: bigint): bigint | null {
  if (whole === 0n) return null;
  return divRound(part * BPS_DENOMINATOR, whole);
}

/** Tax on a tax-exclusive amount. Same as applyBps; named for readability at call sites. */
export function exclusiveTax(net: bigint, rateBps: number | bigint): bigint {
  return applyBps(net, rateBps);
}

/**
 * Splits a tax-inclusive amount: net = gross × 10 000 / (10 000 + rate), rounded once;
 * tax = gross − net, so net + tax always equals gross exactly.
 */
export function splitInclusive(
  gross: bigint,
  rateBps: number | bigint,
): { net: bigint; tax: bigint } {
  const r = toBps(rateBps, 1_000_000n);
  const net = divRound(gross * BPS_DENOMINATOR, BPS_DENOMINATOR + r);
  return { net, tax: gross - net };
}

const RATE = /^(0|[1-9][0-9]{0,9})(\.[0-9]{1,8})?$/;

/** Parses a positive decimal FX rate string ("2.45", "83.12345678") into a 10^8-scaled bigint. */
export function parseRate(text: string): bigint {
  if (!RATE.test(text)) {
    throw new MoneyError("invalid_rate", "Rate must be a decimal string with up to 8 decimals");
  }
  const [whole = "0", frac = ""] = text.split(".");
  const scaled = BigInt(whole) * RATE_SCALE + BigInt(frac.padEnd(RATE_DECIMALS, "0"));
  if (scaled === 0n) throw new MoneyError("invalid_rate", "Rate must be greater than zero");
  return scaled;
}

/** Formats a 10^8-scaled rate with exactly 8 decimals ("2.45000000"). */
export function formatRate(scaled: bigint): string {
  if (scaled <= 0n) throw new MoneyError("invalid_rate", "Rate must be greater than zero");
  const whole = scaled / RATE_SCALE;
  const frac = (scaled % RATE_SCALE).toString().padStart(RATE_DECIMALS, "0");
  return `${whole.toString()}.${frac}`;
}

function checkExponent(e: number): bigint {
  if (!Number.isInteger(e) || e < 0 || e > 4) {
    throw new MoneyError("invalid_exponent", "Currency exponent must be an integer 0..4");
  }
  return BigInt(e);
}

export interface ConvertInput {
  /** Amount in the source currency's minor units. */
  amountMinor: bigint;
  /** ISO-4217 minor-unit exponent of the source currency (JPY 0, INR 2, KWD 3). */
  fromExponent: number;
  /** Exponent of the target currency. */
  toExponent: number;
  /** Target units per 1 source unit, scaled by 10^8 (see parseRate). */
  rateScaled: bigint;
  /** Agency buffer added on top of the rate, in bps (150 = +1.5%). */
  bufferBps?: number | bigint;
}

/**
 * Converts between currencies with ONE rounding: rate, buffer and exponent shift are combined into
 * a single exact fraction before rounding half away from zero (D-054 decision 7).
 */
export function convertMinor(input: ConvertInput): bigint {
  const from = checkExponent(input.fromExponent);
  const to = checkExponent(input.toExponent);
  if (input.rateScaled <= 0n)
    throw new MoneyError("invalid_rate", "Rate must be greater than zero");
  const buffer = toBps(input.bufferBps ?? 0, BPS_DENOMINATOR);
  let numerator = input.amountMinor * input.rateScaled * (BPS_DENOMINATOR + buffer);
  let denominator = RATE_SCALE * BPS_DENOMINATOR;
  if (to > from) numerator *= 10n ** (to - from);
  else denominator *= 10n ** (from - to);
  return assertInt64(divRound(numerator, denominator));
}

/** Exact sum with an int64 check on the result. */
export function sum(values: readonly bigint[]): bigint {
  return assertInt64(values.reduce((a, b) => a + b, 0n));
}

/**
 * Splits `total` across `weights` by the largest-remainder method (D-054 decision 6):
 * every share is floor(total × w / Σw); the leftover units go one each to the largest
 * remainders, ties broken by position (earlier first). The shares always sum to `total`.
 * A negative total is split as its absolute value and negated (symmetric).
 */
export function allocate(total: bigint, weights: readonly bigint[]): bigint[] {
  if (weights.length === 0) throw new MoneyError("invalid_weights", "Nothing to allocate to");
  if (weights.some((w) => w < 0n)) throw new MoneyError("invalid_weights", "Negative weight");
  const totalWeight = weights.reduce((a, b) => a + b, 0n);
  if (totalWeight === 0n) {
    if (total === 0n) return weights.map(() => 0n);
    throw new MoneyError("invalid_weights", "All weights are zero");
  }
  if (total < 0n) return allocate(-total, weights).map((v) => -v);
  const shares = weights.map((w) => (total * w) / totalWeight);
  const remainders = weights.map((w, i) => ({ i, r: (total * w) % totalWeight }));
  // Fewer leftover units than weights: each share's floor loses less than one unit.
  const left = Number(total - shares.reduce((a, b) => a + b, 0n));
  remainders.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  const bumped = new Set(remainders.slice(0, left).map((x) => x.i));
  return shares.map((share, i) => (bumped.has(i) ? share + 1n : share));
}

/**
 * Splits `total` over rows of parts (FIN-004 credit notes, D-092): first over the rows in proportion
 * to each row's sum, then within each row over its parts in proportion to them, both by `allocate`.
 * Exact (the result sums to `total`) and no part exceeds what it holds. 0 ≤ total ≤ Σ all parts.
 */
export function allocateAcross(total: bigint, rows: readonly (readonly bigint[])[]): bigint[][] {
  if (rows.some((r) => r.some((v) => v < 0n)))
    throw new MoneyError("invalid_weights", "Negative part");
  const rowSums = rows.map((r) => sum(r));
  if (total < 0n || total > sum(rowSums))
    throw new MoneyError("invalid_weights", "Total outside 0 and the sum of the parts");
  // A row whose parts are all zero gets a zero share; `allocate` then returns zeros for it.
  const shares = allocate(total, rowSums);
  return rows.map((r) => allocate(shares.shift() as bigint, r));
}

/** Groups an integer string the Indian way: 12,34,56,789. */
function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const head = digits.slice(0, -3);
  const tail = digits.slice(-3);
  return `${head.replace(/\B(?=(\d{2})+$)/g, ",")},${tail}`;
}

/**
 * Display formatting only (never parse it back): Indian digit grouping, fixed decimals for the
 * currency's exponent, optional symbol. formatMinor(12345678n, 2, "₹") → "₹1,23,456.78".
 */
export function formatMinor(amount: bigint, exponent: number, symbol = ""): string {
  const e = checkExponent(exponent);
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const scale = 10n ** e;
  const whole = groupIndian((abs / scale).toString());
  const frac = e === 0n ? "" : `.${(abs % scale).toString().padStart(Number(e), "0")}`;
  return `${negative ? "-" : ""}${symbol}${whole}${frac}`;
}

/** formatMinor for INR paise with the rupee symbol. */
export function formatInr(paise: bigint): string {
  return formatMinor(paise, 2, "₹");
}
