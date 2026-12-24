/**
 * ANL-001-BE pure rules of the employee performance report (D-097): the IST period and snapshot
 * boundaries, the conversion rate rounding (half away from zero, null without enquiries), and the
 * audience serializer (revenue key present only with sensitive.financial_reports).
 */
import { performanceQuerySchema, PERFORMANCE_FINANCIAL_KEY } from "@ghar/contracts";
import { describe, expect, it } from "vitest";
import {
  conversionBps,
  emptyCounts,
  toEmployeePerformance,
} from "../src/reports/performance-figures";
import { performanceWindow } from "../src/reports/performance-window";

describe("performance window (IST calendar days)", () => {
  it("runs from 00:00 IST of from to 00:00 IST of the day after to, asOf is today IST", () => {
    // 2026-12-23T19:00Z is 2026-12-24 00:30 IST.
    const w = performanceWindow("2026-11-01", "2026-11-30", new Date("2026-12-23T19:00:00Z"));
    expect(w.start.toISOString()).toBe("2026-10-31T18:30:00.000Z");
    expect(w.end.toISOString()).toBe("2026-11-30T18:30:00.000Z");
    expect(w.asOf).toBe("2026-12-24");
    expect(w.overdueBefore.toISOString()).toBe("2026-12-23T18:30:00.000Z");
  });

  it("a one-day period is exactly 24 hours", () => {
    const w = performanceWindow("2026-03-31", "2026-03-31", new Date("2026-12-24T06:00:00Z"));
    expect(w.end.getTime() - w.start.getTime()).toBe(24 * 60 * 60 * 1000);
  });
});

describe("conversionBps", () => {
  it("is won x 10 000 / created, rounded half away from zero", () => {
    expect(conversionBps(1, 4)).toBe(2500);
    expect(conversionBps(1, 3)).toBe(3333);
    expect(conversionBps(2, 3)).toBe(6667);
    expect(conversionBps(1, 8)).toBe(1250);
    expect(conversionBps(1, 2)).toBe(5000);
    expect(conversionBps(3, 3)).toBe(10000);
  });

  it("is null when nothing was created", () => {
    expect(conversionBps(0, 0)).toBeNull();
  });

  it("is zero, not null, when enquiries were created but none won", () => {
    expect(conversionBps(0, 5)).toBe(0);
  });
});

describe("toEmployeePerformance (audience serializer)", () => {
  const counts = { ...emptyCounts(), enquiriesCreated: 3, enquiriesWon: 2, revenuePaise: 125050n };
  const base = {
    employee: { id: "0193a9f2-6c1e-7b3a-9f00-00000000aa01", name: "Asha" },
    period: { from: "2026-11-01", to: "2026-11-30", asOf: "2026-12-24" },
    counts,
  };

  it("omits revenuePaise entirely without sensitive.financial_reports", () => {
    const row = toEmployeePerformance({ ...base, includeRevenue: false });
    expect("revenuePaise" in row).toBe(false);
    expect(row.conversionBps).toBe(6667);
    expect(row.employee).toEqual({ employeeId: base.employee.id, name: "Asha" });
  });

  it("returns revenuePaise as a minor-unit string with the key", () => {
    const row = toEmployeePerformance({ ...base, includeRevenue: true });
    expect(row.revenuePaise).toBe("125050");
  });

  it("the keys of the row without revenue match no financial key pattern", () => {
    const row = toEmployeePerformance({ ...base, includeRevenue: false });
    const keys = JSON.stringify(row).match(/"([A-Za-z]+)":/g) ?? [];
    for (const k of keys) expect(PERFORMANCE_FINANCIAL_KEY.test(k)).toBe(false);
  });
});

describe("performanceQuerySchema", () => {
  it("accepts from and to only, at most 366 days inclusive", () => {
    expect(performanceQuerySchema.safeParse({ from: "2026-01-01", to: "2027-01-01" }).success).toBe(
      true,
    );
    expect(performanceQuerySchema.safeParse({ from: "2026-01-01", to: "2027-01-02" }).success).toBe(
      false,
    );
  });

  it("rejects an inverted range and unknown keys", () => {
    expect(performanceQuerySchema.safeParse({ from: "2026-02-02", to: "2026-02-01" }).success).toBe(
      false,
    );
    expect(
      performanceQuerySchema.safeParse({ from: "2026-02-01", to: "2026-02-02", employee: "x" })
        .success,
    ).toBe(false);
  });
});
