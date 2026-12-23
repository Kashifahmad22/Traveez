import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  allocate,
  allocateAcross,
  applyBps,
  assertInt64,
  BPS_DENOMINATOR,
  convertMinor,
  divRound,
  exclusiveTax,
  formatInr,
  formatMinor,
  formatRate,
  INT64_MAX,
  INT64_MIN,
  MoneyError,
  parseMinor,
  parseRate,
  RATE_SCALE,
  ratioBps,
  splitInclusive,
  sum,
  toMinorString,
} from "./index.js";

const code = (f: () => unknown): string => {
  try {
    f();
  } catch (e) {
    if (e instanceof MoneyError) return e.code;
    throw e;
  }
  return "no error";
};

/** Reference rounding written independently (string long division on |n|/|d|). */
function refRound(n: bigint, d: bigint): bigint {
  const neg = n < 0n !== d < 0n;
  const a = n < 0n ? -n : n;
  const b = d < 0n ? -d : d;
  const doubled = (a * 2n) / b; // floor(2a/b)
  const q = (doubled + 1n) / 2n; // floor((2a/b + 1)/2) = round half up for non-negatives
  return neg ? -q : q;
}

const int64 = fc.bigInt({ min: INT64_MIN, max: INT64_MAX });
const amount = fc.bigInt({ min: -(10n ** 15n), max: 10n ** 15n });

describe("divRound: half away from zero", () => {
  it.each([
    [5n, 2n, 3n],
    [-5n, 2n, -3n],
    [5n, -2n, -3n],
    [-5n, -2n, 3n],
    [7n, 2n, 4n],
    [4n, 2n, 2n],
    [249_999n, 100_000n, 2n],
    [250_000n, 100_000n, 3n],
    [-250_000n, 100_000n, -3n],
    [1n, 3n, 0n],
    [2n, 3n, 1n],
    [0n, 7n, 0n],
  ])("%s / %s = %s", (n, d, q) => {
    expect(divRound(n, d)).toBe(q);
  });

  it("rejects division by zero", () => {
    expect(code(() => divRound(1n, 0n))).toBe("division_by_zero");
  });

  it("matches an independent reference and is symmetric around zero (property)", () => {
    fc.assert(
      fc.property(int64, fc.bigInt({ min: 1n, max: 10n ** 12n }), (n, d) => {
        expect(divRound(n, d)).toBe(refRound(n, d));
        expect(divRound(-n, d)).toBe(-divRound(n, d));
        // The rounding error is at most half a unit.
        const r = divRound(n, d);
        const err = r * d - n;
        expect(2n * (err < 0n ? -err : err) <= d).toBe(true);
      }),
    );
  });

  it("is monotonic in the numerator (property)", () => {
    fc.assert(
      fc.property(amount, amount, fc.bigInt({ min: 1n, max: 10n ** 9n }), (a, b, d) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        expect(divRound(lo, d) <= divRound(hi, d)).toBe(true);
      }),
    );
  });
});

describe("int64 bounds and wire format", () => {
  it("accepts the extremes and rejects one past them", () => {
    expect(assertInt64(INT64_MAX)).toBe(INT64_MAX);
    expect(assertInt64(INT64_MIN)).toBe(INT64_MIN);
    expect(code(() => assertInt64(INT64_MAX + 1n))).toBe("amount_out_of_range");
    expect(code(() => assertInt64(INT64_MIN - 1n))).toBe("amount_out_of_range");
  });

  it.each(["0", "1", "-1", "9223372036854775807", "-9223372036854775808"])("parses %s", (s) => {
    expect(toMinorString(parseMinor(s))).toBe(s);
  });

  it.each(["", "-0", "01", "1.0", "1e3", " 1", "+1", "0x10", "١٢"])("rejects %j", (s) => {
    expect(code(() => parseMinor(s))).toBe("invalid_amount");
  });

  it("rejects values outside int64 on parse and on serialise", () => {
    expect(code(() => parseMinor("9223372036854775808"))).toBe("amount_out_of_range");
    expect(code(() => toMinorString(INT64_MIN - 1n))).toBe("amount_out_of_range");
  });

  it("round-trips every int64 (property)", () => {
    fc.assert(
      fc.property(int64, (v) => {
        expect(parseMinor(toMinorString(v))).toBe(v);
      }),
    );
  });
});

describe("basis points", () => {
  it("applies rates with one rounding", () => {
    expect(applyBps(10_000n, 500)).toBe(500n); // 5% of ₹100
    expect(applyBps(1n, 5_000)).toBe(1n); // 0.5 paise → 1
    expect(applyBps(-1n, 5_000)).toBe(-1n);
    expect(applyBps(1n, 4_999)).toBe(0n);
    expect(applyBps(150_000n, 1_800n)).toBe(27_000n);
    expect(exclusiveTax(150_000n, 1_800)).toBe(27_000n);
  });

  it("validates bps", () => {
    expect(code(() => applyBps(1n, 1.5))).toBe("invalid_bps");
    expect(code(() => applyBps(1n, -1))).toBe("invalid_bps");
    expect(code(() => applyBps(1n, 1_000_001))).toBe("invalid_bps");
    expect(code(() => applyBps(INT64_MAX, 20_000))).toBe("amount_out_of_range");
  });

  it("ratioBps reports margin %, null when undefined", () => {
    expect(ratioBps(1_500n, 10_000n)).toBe(1_500n);
    expect(ratioBps(1n, 3n)).toBe(3_333n);
    expect(ratioBps(2n, 3n)).toBe(6_667n);
    expect(ratioBps(-1n, 3n)).toBe(-3_333n);
    expect(ratioBps(5n, 0n)).toBeNull();
  });

  it("splitInclusive always reconciles and matches the exclusive rate (property)", () => {
    expect(splitInclusive(5_000_000n, 500)).toEqual({ net: 4_761_905n, tax: 238_095n });
    expect(splitInclusive(105n, 500)).toEqual({ net: 100n, tax: 5n });
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 14n }),
        fc.integer({ min: 0, max: 10_000 }),
        (gross, bps) => {
          const { net, tax } = splitInclusive(gross, bps);
          expect(net + tax).toBe(gross);
          // Re-adding the exclusive tax lands within 1 paisa of the original gross.
          const back = net + exclusiveTax(net, bps);
          expect(back - gross <= 1n && gross - back <= 1n).toBe(true);
        },
      ),
    );
  });
});

describe("FX rates", () => {
  it.each([
    ["2.45", 245_000_000n],
    ["83.12345678", 8_312_345_678n],
    ["0.00000001", 1n],
    ["1", RATE_SCALE],
    ["9999999999.99999999", 999_999_999_999_999_999n],
  ])("parses %s", (text, scaled) => {
    expect(parseRate(text)).toBe(scaled);
  });

  it.each(["", "0", "0.0", "-1", "1.123456789", ".5", "1.", "01.5", "1e2"])("rejects %j", (t) => {
    expect(code(() => parseRate(t))).toBe("invalid_rate");
  });

  it("formats with exactly 8 decimals and round-trips (property)", () => {
    expect(formatRate(245_000_000n)).toBe("2.45000000");
    expect(code(() => formatRate(0n))).toBe("invalid_rate");
    fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: 10n ** 17n }), (s) => {
        expect(parseRate(formatRate(s))).toBe(s);
      }),
    );
  });
});

describe("convertMinor: rate + buffer + exponent in one rounding", () => {
  const rate = (t: string) => parseRate(t);

  it("T11: THB 3,500 × 4 nights at 2.45 with a 150 bps buffer", () => {
    // 14,000 THB × 2.45 × 1.015 = ₹34,814.50 exactly
    expect(
      convertMinor({
        amountMinor: 1_400_000n,
        fromExponent: 2,
        toExponent: 2,
        rateScaled: rate("2.45"),
        bufferBps: 150,
      }),
    ).toBe(3_481_450n);
    // Refreshed rate 2.60 → ₹36,946.00
    expect(
      convertMinor({
        amountMinor: 1_400_000n,
        fromExponent: 2,
        toExponent: 2,
        rateScaled: rate("2.6"),
        bufferBps: 150,
      }),
    ).toBe(3_694_600n);
  });

  it("handles exponent 0 and 3 currencies", () => {
    // ¥10,000 at 0.55 INR/JPY = ₹5,500.00
    expect(
      convertMinor({
        amountMinor: 10_000n,
        fromExponent: 0,
        toExponent: 2,
        rateScaled: rate("0.55"),
      }),
    ).toBe(550_000n);
    // 1.234 KWD (1234 fils) at 270.5 = ₹333.797 → 33380 paise
    expect(
      convertMinor({
        amountMinor: 1_234n,
        fromExponent: 3,
        toExponent: 2,
        rateScaled: rate("270.5"),
      }),
    ).toBe(33_380n);
  });

  it("is the identity at rate 1 with no buffer, and rounds only once", () => {
    expect(
      convertMinor({
        amountMinor: 12_345n,
        fromExponent: 2,
        toExponent: 2,
        rateScaled: RATE_SCALE,
      }),
    ).toBe(12_345n);
    // Two-step rounding would give 1 (1 × 1.4 = 1.4 → 1, then × 1.1 = 1.1 → 1);
    // the single rounding of 1 × 1.4 × 1.1 = 1.54 gives 2.
    expect(
      convertMinor({
        amountMinor: 1n,
        fromExponent: 2,
        toExponent: 2,
        rateScaled: rate("1.4"),
        bufferBps: 1_000,
      }),
    ).toBe(2n);
  });

  it("validates its inputs", () => {
    const base = { amountMinor: 1n, fromExponent: 2, toExponent: 2, rateScaled: RATE_SCALE };
    expect(code(() => convertMinor({ ...base, rateScaled: 0n }))).toBe("invalid_rate");
    expect(code(() => convertMinor({ ...base, fromExponent: 5 }))).toBe("invalid_exponent");
    expect(code(() => convertMinor({ ...base, toExponent: 1.5 }))).toBe("invalid_exponent");
    expect(code(() => convertMinor({ ...base, bufferBps: 10_001 }))).toBe("invalid_bps");
    expect(
      code(() => convertMinor({ ...base, amountMinor: INT64_MAX, rateScaled: 2n * RATE_SCALE })),
    ).toBe("amount_out_of_range");
  });

  it("equals the exact rational value within half a unit (property)", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: -(10n ** 12n), max: 10n ** 12n }),
        fc.bigInt({ min: 1n, max: 10n ** 11n }), // rates up to 1000 per unit
        fc.integer({ min: 0, max: 3 }),
        fc.integer({ min: 0, max: 3 }),
        fc.integer({ min: 0, max: 10_000 }),
        (amountMinor, rateScaled, fromExponent, toExponent, bufferBps) => {
          const got = convertMinor({
            amountMinor,
            rateScaled,
            fromExponent,
            toExponent,
            bufferBps,
          });
          // exact = amount × rate × (1+buf) × 10^(to−from) / (10^8 × 10^4)
          let num = amountMinor * rateScaled * (BPS_DENOMINATOR + BigInt(bufferBps));
          let den = RATE_SCALE * BPS_DENOMINATOR;
          if (toExponent > fromExponent) num *= 10n ** BigInt(toExponent - fromExponent);
          else den *= 10n ** BigInt(fromExponent - toExponent);
          const err = got * den - num;
          expect(2n * (err < 0n ? -err : err) <= den).toBe(true);
        },
      ),
    );
  });
});

describe("allocate: largest remainder", () => {
  it("splits exactly, ties to the earlier line", () => {
    expect(allocate(100n, [1n, 1n, 1n])).toEqual([34n, 33n, 33n]);
    expect(allocate(-100n, [1n, 1n, 1n])).toEqual([-34n, -33n, -33n]);
    expect(allocate(10n, [3n, 0n, 7n])).toEqual([3n, 0n, 7n]);
    expect(allocate(5n, [1n, 2n])).toEqual([2n, 3n]);
    expect(allocate(1n, [2n, 1n, 1n])).toEqual([1n, 0n, 0n]);
    expect(allocate(0n, [0n, 0n])).toEqual([0n, 0n]);
  });

  it("rejects impossible splits", () => {
    expect(code(() => allocate(1n, []))).toBe("invalid_weights");
    expect(code(() => allocate(1n, [1n, -1n]))).toBe("invalid_weights");
    expect(code(() => allocate(1n, [0n, 0n]))).toBe("invalid_weights");
  });

  it("always sums to the total, stays within one unit of the exact share, never negative (property)", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: -(10n ** 12n), max: 10n ** 12n }),
        fc.array(fc.bigInt({ min: 0n, max: 10n ** 9n }), { minLength: 1, maxLength: 30 }),
        (total, weights) => {
          fc.pre(weights.some((w) => w > 0n));
          const shares = allocate(total, weights);
          expect(sum(shares)).toBe(total);
          const W = weights.reduce((a, b) => a + b, 0n);
          shares.forEach((s, i) => {
            const exact = total * (weights[i] ?? 0n); // share × W vs exact × 1
            const diff = s * W - exact;
            expect((diff < 0n ? -diff : diff) < W).toBe(true);
            if (total >= 0n) expect(s >= 0n).toBe(true);
          });
        },
      ),
    );
  });

  it("is deterministic: the same input always gives the same output (property)", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 9n }),
        fc.array(fc.bigInt({ min: 1n, max: 10n ** 6n }), { minLength: 1, maxLength: 10 }),
        (total, weights) => {
          expect(allocate(total, weights)).toEqual(allocate(total, [...weights]));
        },
      ),
    );
  });
});

describe("sum and formatting", () => {
  it("sums exactly and guards int64", () => {
    expect(sum([])).toBe(0n);
    expect(sum([1n, 2n, -3n])).toBe(0n);
    expect(code(() => sum([INT64_MAX, 1n]))).toBe("amount_out_of_range");
  });

  it.each([
    [0n, "₹0.00"],
    [5n, "₹0.05"],
    [12_345_678n, "₹1,23,456.78"],
    [10_000_000_000n, "₹10,00,00,000.00"],
    [-99_999n, "-₹999.99"],
    [123_456n, "₹1,234.56"],
  ])("formatInr(%s) = %s", (p, s) => {
    expect(formatInr(p)).toBe(s);
  });

  it("formats other exponents, without a symbol by default", () => {
    expect(formatMinor(1_234_567n, 0)).toBe("12,34,567");
    expect(formatMinor(1_234n, 3, "KD ")).toBe("KD 1.234");
    expect(code(() => formatMinor(1n, -1))).toBe("invalid_exponent");
  });
});

describe("allocateAcross (FIN-004 credit notes, D-092)", () => {
  it("splits over rows by row totals, then within each row by its parts; exact", () => {
    // Two invoice lines: [taxable, CGST, SGST] = 24,000.00 + 600 + 600 and 10,000.00 + 900 + 900.
    const rows = [
      [2_400_000n, 60_000n, 60_000n],
      [1_000_000n, 90_000n, 90_000n],
    ];
    const out = allocateAcross(1_000_000n, rows);
    expect(out.flat().reduce((a, b) => a + b, 0n)).toBe(1_000_000n);
    // Rows by totals 2,520,000 : 1,180,000 → 681,081 and 318,919 (the leftover paisa goes to the larger remainder).
    expect(out).toEqual([
      [648_649n, 16_216n, 16_216n],
      [270_271n, 24_324n, 24_324n],
    ]);
  });

  it("the whole total returns every part; zero returns zeros", () => {
    const rows = [
      [7n, 1n],
      [3n, 0n],
    ];
    expect(allocateAcross(11n, rows)).toEqual(rows);
    expect(allocateAcross(0n, rows)).toEqual([
      [0n, 0n],
      [0n, 0n],
    ]);
  });

  it("never gives a part more than it holds when the total is within the rows' sum", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.array(fc.bigInt({ min: 0n, max: 10_000_000n }), { minLength: 1, maxLength: 4 }),
          {
            minLength: 1,
            maxLength: 6,
          },
        ),
        fc.bigInt({ min: 0n, max: 1n << 40n }),
        (rows, seed) => {
          const all = rows.flat().reduce((a, b) => a + b, 0n);
          fc.pre(all > 0n);
          const total = seed % (all + 1n);
          const out = allocateAcross(total, rows);
          expect(out.flat().reduce((a, b) => a + b, 0n)).toBe(total);
          out.forEach((r, i) =>
            r.forEach((v, j) => expect(v >= 0n && v <= (rows[i]?.[j] ?? -1n)).toBe(true)),
          );
        },
      ),
    );
  });

  it("refuses a total above the rows' sum or negative parts", () => {
    expect(code(() => allocateAcross(12n, [[11n]]))).toBe("invalid_weights");
    expect(code(() => allocateAcross(1n, [[-1n, 2n]]))).toBe("invalid_weights");
  });
});
