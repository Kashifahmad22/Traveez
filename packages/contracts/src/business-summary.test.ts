import { describe, expect, it } from "vitest";
import {
  BUSINESS_SUMMARY_ROUTES,
  businessSummarySchema,
  businessSummaryRowSchema,
  BUSINESS_SUMMARY_MONEY_KEY,
} from "./business-summary.js";

const ID = "6f1f8a3e-1d2b-4c5d-8e9f-0a1b2c3d4e5f";
const counts = {
  enquiriesCreated: 20,
  quotationsCreated: 12,
  bookingsCreated: 6,
  bookingsCancelled: 1,
  enquiriesWon: 6,
  conversionBps: 3000,
};
const money = { bookedPaise: "500000000", collectedPaise: "-150000", receivablePaise: "120000000" };
const row = { department: { departmentId: ID, name: "Sales" }, ...counts };

describe("ANL-002 business summary (D-098)", () => {
  it("one read route behind reports.view", () => {
    expect(BUSINESS_SUMMARY_ROUTES).toEqual([
      { method: "GET", path: "/reports/business-summary", permission: "reports.view" },
    ]);
  });

  it("a row has counts only without the financial key: no money key at all", () => {
    expect(businessSummaryRowSchema.safeParse(row).success).toBe(true);
    expect(Object.keys(row).filter((k) => BUSINESS_SUMMARY_MONEY_KEY.test(k))).toEqual([]);
  });

  it("the no-department row has department null; money is all three or none", () => {
    expect(businessSummaryRowSchema.safeParse({ ...row, department: null }).success).toBe(true);
    expect(businessSummaryRowSchema.safeParse({ ...row, ...money }).success).toBe(true);
    expect(businessSummaryRowSchema.safeParse({ ...row, bookedPaise: "1" }).success).toBe(false);
    expect(
      businessSummaryRowSchema.safeParse({ ...row, ...money, receivablePaise: "-1" }).success,
    ).toBe(false);
  });

  it("collected may be negative (refunds in the period); booked and receivable never", () => {
    expect(
      businessSummaryRowSchema.safeParse({ ...row, ...money, bookedPaise: "-1" }).success,
    ).toBe(false);
    expect(
      businessSummaryRowSchema.safeParse({ ...row, ...money, collectedPaise: "-1" }).success,
    ).toBe(true);
  });

  it("the summary: period, asOf, rows and the server's total row (department null)", () => {
    const total = { department: null, ...counts };
    expect(
      businessSummarySchema.safeParse({
        from: "2026-12-01",
        to: "2026-12-31",
        asOf: "2027-01-02",
        rows: [row],
        total,
      }).success,
    ).toBe(true);
    expect(
      businessSummarySchema.safeParse({
        from: "2026-12-01",
        to: "2026-12-31",
        asOf: "2027-01-02",
        rows: [row],
      }).success,
    ).toBe(false);
  });
});
