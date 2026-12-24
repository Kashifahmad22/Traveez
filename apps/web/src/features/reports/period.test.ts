import { describe, expect, it } from "vitest";
import { lastMonth, resolvePeriod, thisMonth, validatePeriod } from "./period";

// 06:30 UTC on 24 Dec 2026 is 12:00 IST on the same day.
const NOW = new Date("2026-12-24T06:30:00Z");

describe("quick periods (IST)", () => {
  it("this month runs from the 1st to today", () => {
    expect(thisMonth(NOW)).toEqual({ from: "2026-12-01", to: "2026-12-24" });
  });

  it("uses the IST date, not the UTC date, near midnight", () => {
    // 20:00 UTC on 24 Dec is 01:30 IST on 25 Dec.
    expect(thisMonth(new Date("2026-12-24T20:00:00Z"))).toEqual({
      from: "2026-12-01",
      to: "2026-12-25",
    });
  });

  it("last month covers the whole previous calendar month", () => {
    expect(lastMonth(NOW)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
  });

  it("last month rolls back over the year boundary", () => {
    expect(lastMonth(new Date("2027-01-10T06:30:00Z"))).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
    });
  });

  it("last month in a leap February", () => {
    expect(lastMonth(new Date("2028-03-05T06:30:00Z"))).toEqual({
      from: "2028-02-01",
      to: "2028-02-29",
    });
  });
});

describe("validatePeriod (mirrors performanceQuerySchema)", () => {
  it("accepts a range of exactly 366 days", () => {
    expect(validatePeriod("2025-12-24", "2026-12-24").ok).toBe(true);
  });

  it("rejects To before From on the To field", () => {
    expect(validatePeriod("2026-12-10", "2026-12-09")).toEqual({
      ok: false,
      errors: { to: "To must not be before From." },
    });
  });

  it("rejects more than 366 days on the To field", () => {
    expect(validatePeriod("2025-12-23", "2026-12-24")).toEqual({
      ok: false,
      errors: { to: "Choose at most 366 days." },
    });
  });

  it("rejects an empty or impossible date", () => {
    expect(validatePeriod("", "2026-12-24")).toEqual({
      ok: false,
      errors: { from: "Enter a valid From date." },
    });
    expect(validatePeriod("2026-02-30", "2026-12-24").ok).toBe(false);
  });
});

describe("resolvePeriod", () => {
  const fallback = { from: "2026-12-01", to: "2026-12-24" };

  it("uses a valid pair from the URL", () => {
    expect(resolvePeriod(new URLSearchParams("from=2026-11-01&to=2026-11-30"), fallback)).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
    });
  });

  it("falls back when the pair is missing or invalid", () => {
    expect(resolvePeriod(new URLSearchParams(""), fallback)).toBe(fallback);
    expect(resolvePeriod(new URLSearchParams("from=2026-12-10&to=2026-12-01"), fallback)).toBe(
      fallback,
    );
  });
});
