/**
 * ANL-002-BE business summary, pure parts (D-098): reach by reports.view scope, the per-audience serializer
 * (money keys absent without sensitive.financial_reports, never null), the total as the sum of the rows, and
 * the conversion (won × 10 000 / created, half away from zero).
 */
import { describe, expect, it } from "vitest";
import { BUSINESS_SUMMARY_MONEY_KEY, businessSummaryRowSchema } from "@ghar/contracts";
import {
  emptySummaryCounts,
  sumSummaryCounts,
  type SummaryCounts,
  toSummaryRow,
} from "../src/reports/business-summary-figures";
import { summaryReachOf } from "../src/reports/business-summary.service";
import type { Principal } from "../src/access/access-core";
import { PermissionDeniedException } from "../src/access/exceptions";

const counts = (over: Partial<SummaryCounts> = {}): SummaryCounts => ({
  ...emptySummaryCounts(),
  ...over,
});

const principal = (over: Partial<Principal>): Principal => ({
  userId: "u",
  employeeId: "e",
  organizationId: "o",
  isOwner: false,
  departmentIds: [],
  grants: new Map(),
  sensitive: new Set(),
  maxDiscountBps: 0,
  permissionsVersion: 1,
  ...over,
});

const DEPT = { departmentId: "00000000-0000-4000-8000-000000000001", name: "Sales" };

describe("summaryReachOf", () => {
  it("owner and all scope reach every department", () => {
    expect(summaryReachOf(principal({ isOwner: true }))).toEqual({ kind: "all" });
    expect(summaryReachOf(principal({ grants: new Map([["reports.view", "all"]]) }))).toEqual({
      kind: "all",
    });
  });

  it("department scope reaches the caller's departments only", () => {
    expect(
      summaryReachOf(
        principal({
          departmentIds: [DEPT.departmentId],
          grants: new Map([["reports.view", "department"]]),
        }),
      ),
    ).toEqual({ kind: "department", departmentIds: [DEPT.departmentId] });
  });

  it("own and assigned scope are refused, naming reports.view", () => {
    for (const scope of ["own", "assigned"] as const) {
      let thrown: unknown;
      try {
        summaryReachOf(principal({ grants: new Map([["reports.view", scope]]) }));
      } catch (e) {
        thrown = e;
      }
      expect(thrown).toBeInstanceOf(PermissionDeniedException);
      expect((thrown as PermissionDeniedException).requiredPermission).toBe("reports.view");
    }
  });
});

describe("toSummaryRow", () => {
  it("omits all three money keys without the audience (never null)", () => {
    const row = toSummaryRow({
      department: DEPT,
      counts: counts({ bookedPaise: 5n, collectedPaise: -3n, receivablePaise: 7n }),
      includeMoney: false,
    });
    expect(Object.keys(row)).not.toContain("bookedPaise");
    expect(Object.keys(row)).not.toContain("collectedPaise");
    expect(Object.keys(row)).not.toContain("receivablePaise");
    expect(JSON.stringify(row)).not.toMatch(BUSINESS_SUMMARY_MONEY_KEY);
  });

  it("carries the money as decimal strings, collected may be negative", () => {
    const row = toSummaryRow({
      department: null,
      counts: counts({ bookedPaise: 150000n, collectedPaise: -2500n, receivablePaise: 0n }),
      includeMoney: true,
    });
    expect(row).toMatchObject({
      department: null,
      bookedPaise: "150000",
      collectedPaise: "-2500",
      receivablePaise: "0",
    });
  });

  it("conversion is won × 10 000 / created, half away from zero, null when nothing was created", () => {
    const row = (won: number, created: number) =>
      toSummaryRow({
        department: DEPT,
        counts: counts({ enquiriesWon: won, enquiriesCreated: created }),
        includeMoney: false,
      }).conversionBps;
    expect(row(1, 3)).toBe(3333);
    expect(row(2, 3)).toBe(6667);
    expect(row(0, 0)).toBeNull();
    expect(row(1, 1)).toBe(10000);
  });

  it("rejects a row that carries only some of the money keys", () => {
    expect(() =>
      businessSummaryRowSchema.parse({
        department: DEPT,
        enquiriesCreated: 0,
        enquiriesWon: 0,
        conversionBps: null,
        quotationsCreated: 0,
        bookingsCreated: 0,
        bookingsCancelled: 0,
        bookedPaise: "1",
      }),
    ).toThrow();
  });
});

describe("sumSummaryCounts (the total row)", () => {
  it("adds every counter and money figure of the rows", () => {
    const total = sumSummaryCounts([
      counts({ enquiriesCreated: 2, enquiriesWon: 1, bookedPaise: 100n, collectedPaise: -5n }),
      counts({ enquiriesCreated: 3, enquiriesWon: 1, bookedPaise: 50n, receivablePaise: 9n }),
    ]);
    expect(total).toMatchObject({
      enquiriesCreated: 5,
      enquiriesWon: 2,
      bookedPaise: 150n,
      collectedPaise: -5n,
      receivablePaise: 9n,
    });
    // 2 / 5 = 40% = 4000 bps, from the summed won and created (not an average of row rates).
    expect(
      toSummaryRow({ department: null, counts: total, includeMoney: false }).conversionBps,
    ).toBe(4000);
  });
});
