import { describe, expect, it } from "vitest";
import {
  employeePerformanceListSchema,
  employeePerformanceSchema,
  PERFORMANCE_FINANCIAL_KEY,
  performanceQuerySchema,
  REPORT_ROUTES,
} from "./reports.js";

const ID = "6f1f8a3e-1d2b-4c5d-8e9f-0a1b2c3d4e5f";
const row = {
  employee: { employeeId: ID, name: "S1" },
  from: "2026-12-01",
  to: "2026-12-31",
  asOf: "2027-01-02",
  enquiries: { created: 10, open: 4, won: 4, lost: 2 },
  conversionBps: 4000,
  followUps: { completed: 12, overdueOpen: 1 },
  quotations: { created: 6, converted: 4 },
  bookings: { created: 4, cancelled: 1 },
};

describe("ANL-001 employee performance (D-097)", () => {
  it("two read routes behind reports.view; AC-16's path is the single-employee one", () => {
    expect(REPORT_ROUTES).toEqual([
      { method: "GET", path: "/employees/:id/performance", permission: "reports.view" },
      { method: "GET", path: "/reports/employee-performance", permission: "reports.view" },
    ]);
  });

  it("the period is from/to, inclusive, at most 366 days, to not before from; nothing else", () => {
    expect(performanceQuerySchema.safeParse({ from: "2026-12-01", to: "2026-12-31" }).success).toBe(
      true,
    );
    expect(performanceQuerySchema.safeParse({ from: "2026-01-01", to: "2027-01-01" }).success).toBe(
      true,
    );
    expect(performanceQuerySchema.safeParse({ from: "2026-01-01", to: "2027-01-02" }).success).toBe(
      false,
    );
    expect(performanceQuerySchema.safeParse({ from: "2026-12-31", to: "2026-12-01" }).success).toBe(
      false,
    );
    expect(
      performanceQuerySchema.safeParse({ from: "2026-12-01", to: "2026-12-31", employeeId: ID })
        .success,
    ).toBe(false);
  });

  it("counts only without the financial key: no money key at all", () => {
    expect(employeePerformanceSchema.safeParse(row).success).toBe(true);
    const keys = JSON.stringify(row).match(/"(\w+)":/g) ?? [];
    expect(keys.filter((k) => PERFORMANCE_FINANCIAL_KEY.test(k))).toEqual([]);
  });

  it("revenue is present only as the optional revenuePaise (sensitive.financial_reports)", () => {
    expect(employeePerformanceSchema.safeParse({ ...row, revenuePaise: "123400" }).success).toBe(
      true,
    );
    expect(employeePerformanceSchema.safeParse({ ...row, revenuePaise: null }).success).toBe(false);
    expect(PERFORMANCE_FINANCIAL_KEY.test("revenuePaise")).toBe(true);
    expect(employeePerformanceSchema.safeParse({ ...row, marginPaise: "1" }).success).toBe(false);
  });

  it("counts are non-negative integers; conversion is basis points or null when nothing was created", () => {
    expect(
      employeePerformanceSchema.safeParse({ ...row, enquiries: { ...row.enquiries, created: -1 } })
        .success,
    ).toBe(false);
    expect(employeePerformanceSchema.safeParse({ ...row, conversionBps: null }).success).toBe(true);
    expect(employeePerformanceSchema.safeParse({ ...row, conversionBps: 10_001 }).success).toBe(
      false,
    );
  });

  it("the list carries the period and one row per employee in the caller's reports.view scope", () => {
    expect(
      employeePerformanceListSchema.safeParse({
        from: row.from,
        to: row.to,
        asOf: row.asOf,
        items: [row],
      }).success,
    ).toBe(true);
  });
});
