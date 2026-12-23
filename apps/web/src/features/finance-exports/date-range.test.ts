import { describe, expect, it } from "vitest";
import { defaultDateRange, financialYearStart, validateDateRange } from "./date-range";

describe("accountant exports: date range", () => {
  it("starts the financial year on 1 April of the IST year", () => {
    expect(financialYearStart("2026-12-23")).toBe("2026-04-01");
    expect(financialYearStart("2026-04-01")).toBe("2026-04-01");
    expect(financialYearStart("2026-03-31")).toBe("2025-04-01");
  });

  it("defaults to 1 April of the current financial year through today in IST", () => {
    // 2026-12-23 00:30 IST is still 22 Dec in UTC; the default follows IST.
    expect(defaultDateRange(new Date("2026-12-22T19:00:00.000Z"))).toEqual({
      from: "2026-04-01",
      to: "2026-12-23",
    });
  });

  it("accepts a range of up to 366 days inclusive", () => {
    expect(validateDateRange("2025-12-23", "2026-12-23").ok).toBe(true);
    expect(validateDateRange("2025-12-22", "2026-12-23")).toEqual({
      ok: false,
      errors: { to: "Choose at most 366 days." },
    });
  });

  it("rejects a To date before From", () => {
    expect(validateDateRange("2026-05-02", "2026-05-01")).toEqual({
      ok: false,
      errors: { to: "To must not be before From." },
    });
  });

  it("rejects an impossible or empty date on its own field", () => {
    expect(validateDateRange("2026-02-30", "2026-03-01")).toEqual({
      ok: false,
      errors: { from: "Enter a valid From date." },
    });
    expect(validateDateRange("2026-04-01", "")).toEqual({
      ok: false,
      errors: { to: "Enter a valid To date." },
    });
  });

  it("returns the contract query for a valid range", () => {
    expect(validateDateRange("2026-04-01", "2026-04-30")).toEqual({
      ok: true,
      query: { from: "2026-04-01", to: "2026-04-30" },
    });
  });
});
