import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  bpsSchema,
  currencyExponent,
  fxRateSchema,
  fxSnapshotSchema,
  moneySchema,
  nonNegativePaiseSchema,
  paiseSchema,
  parsePaise,
  percentBpsSchema,
  serializePaise,
} from "./money.js";

describe("paise wire format", () => {
  it("serializes ₹60,000 as the string '6000000' and round-trips through JSON", () => {
    const total = 60_000n * 100n;
    const dto = { totalPaise: serializePaise(total), receivedPaise: serializePaise(2_000_000n) };
    const json = JSON.stringify(dto);
    expect(json).toBe('{"totalPaise":"6000000","receivedPaise":"2000000"}');
    const back = JSON.parse(json) as typeof dto;
    expect(parsePaise(back.totalPaise) - parsePaise(back.receivedPaise)).toBe(4_000_000n);
  });

  it("accepts integer strings including negatives and int64 bounds", () => {
    for (const ok of ["0", "1", "-1", "9223372036854775807", "-9223372036854775808"]) {
      expect(paiseSchema.safeParse(ok).success, ok).toBe(true);
    }
  });

  it("rejects floats, numbers, exponents, padding and out-of-range values", () => {
    for (const bad of [
      "1.5",
      "1e3",
      " 12",
      "+5",
      "007",
      "",
      "-0.0",
      "9223372036854775808",
      "-9223372036854775809",
      "12345678901234567890",
      "₹100",
    ]) {
      expect(paiseSchema.safeParse(bad).success, bad).toBe(false);
    }
    // JS numbers are not accepted on the wire, even integral ones.
    expect(paiseSchema.safeParse(100).success).toBe(false);
    expect(paiseSchema.safeParse(10.5).success).toBe(false);
  });

  it("non-negative variant rejects negatives", () => {
    expect(nonNegativePaiseSchema.safeParse("-1").success).toBe(false);
    expect(nonNegativePaiseSchema.safeParse("0").success).toBe(true);
  });

  it("serializePaise refuses values outside int64", () => {
    expect(() => serializePaise(2n ** 63n)).toThrow(RangeError);
    expect(serializePaise(-(2n ** 63n))).toBe("-9223372036854775808");
  });

  it("parsePaise throws on invalid wire input", () => {
    expect(() => parsePaise("12.50")).toThrow(z.ZodError);
  });
});

describe("foreign money", () => {
  it("uses ISO-4217 exponents", () => {
    expect(currencyExponent("INR")).toBe(2);
    expect(currencyExponent("JPY")).toBe(0);
    expect(currencyExponent("KWD")).toBe(3);
  });

  it("validates currency + minor units and rejects unknown currencies or extra fields", () => {
    expect(moneySchema.parse({ currency: "THB", amountMinor: "350000" })).toEqual({
      currency: "THB",
      amountMinor: "350000",
    });
    expect(moneySchema.safeParse({ currency: "XYZ", amountMinor: "1" }).success).toBe(false);
    expect(moneySchema.safeParse({ currency: "usd", amountMinor: "1" }).success).toBe(false);
    expect(moneySchema.safeParse({ currency: "USD", amountMinor: 1 }).success).toBe(false);
    expect(
      moneySchema.safeParse({ currency: "USD", amountMinor: "1", amountMajor: 0.01 }).success,
    ).toBe(false);
  });
});

describe("basis points", () => {
  it("accepts integer bps (5% = 500, 18% = 1800) and rejects fractions/negatives", () => {
    expect(bpsSchema.parse(500)).toBe(500);
    expect(bpsSchema.parse(1800)).toBe(1800);
    for (const bad of [5.5, -1, 100_001, "500", Number.NaN]) {
      expect(bpsSchema.safeParse(bad).success, String(bad)).toBe(false);
    }
    expect(percentBpsSchema.safeParse(10_001).success).toBe(false);
  });
});

describe("FX rates", () => {
  it("accepts positive decimal strings with ≤ 8 fraction digits", () => {
    for (const ok of ["2.45", "83.12345678", "1", "0.5", "1000"]) {
      expect(fxRateSchema.safeParse(ok).success, ok).toBe(true);
    }
  });

  it("rejects zero, negatives, numbers, and excess precision", () => {
    for (const bad of ["0", "0.00000000", "-1.2", "1.123456789", "1.", ".5", "1e2", 2.45]) {
      expect(fxRateSchema.safeParse(bad).success, String(bad)).toBe(false);
    }
  });

  it("validates a snapshot with a date and source", () => {
    const snap = {
      currency: "THB",
      rateToInr: "2.45",
      rateDate: "2026-12-01",
      source: "MANUAL",
      bufferBps: 150,
    };
    expect(fxSnapshotSchema.parse(snap)).toEqual(snap);
    expect(fxSnapshotSchema.safeParse({ ...snap, rateDate: "01/12/2026" }).success).toBe(false);
  });
});
