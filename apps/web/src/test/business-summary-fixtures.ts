import type { BusinessSummary, BusinessSummaryRow } from "@ghar/contracts";

/** Valid RFC 9562 UUIDs (version 7, variant 8). */
export const DEPT_SALES = { departmentId: "01970000-0000-7000-8000-0000000000d1", name: "Sales" };
export const DEPT_OPS = {
  departmentId: "01970000-0000-7000-8000-0000000000d2",
  name: "Operations",
};

export const BS_PERIOD = { from: "2026-12-01", to: "2026-12-24" } as const;
export const BS_AS_OF = "2026-12-24";

type Overrides = Partial<BusinessSummaryRow>;

/** One department row as the API would return it. Figures are server output; tests never derive them. */
export function summaryRow(overrides: Overrides = {}): BusinessSummaryRow {
  return {
    department: DEPT_SALES,
    enquiriesCreated: 0,
    enquiriesWon: 0,
    conversionBps: null,
    quotationsCreated: 0,
    bookingsCreated: 0,
    bookingsCancelled: 0,
    ...overrides,
  };
}

/** Rows with the money keys (sensitive.financial_reports). Collected may be negative. */
export const SALES_WITH_MONEY = summaryRow({
  department: DEPT_SALES,
  enquiriesCreated: 10,
  enquiriesWon: 4,
  conversionBps: 4000,
  quotationsCreated: 6,
  bookingsCreated: 3,
  bookingsCancelled: 1,
  bookedPaise: "25000000",
  collectedPaise: "12345678",
  receivablePaise: "1000000",
});

export const OPS_WITH_MONEY = summaryRow({
  department: DEPT_OPS,
  enquiriesCreated: 5,
  enquiriesWon: 1,
  conversionBps: 2000,
  quotationsCreated: 2,
  bookingsCreated: 1,
  bookingsCancelled: 0,
  bookedPaise: "5000000",
  collectedPaise: "-50000",
  receivablePaise: "0",
});

export const NO_DEPT_WITH_MONEY = summaryRow({
  department: null,
  enquiriesCreated: 2,
  enquiriesWon: 0,
  conversionBps: 0,
  quotationsCreated: 0,
  bookingsCreated: 0,
  bookingsCancelled: 0,
  bookedPaise: "0",
  collectedPaise: "0",
  receivablePaise: "0",
});

export const TOTAL_WITH_MONEY = summaryRow({
  department: null,
  enquiriesCreated: 17,
  enquiriesWon: 5,
  conversionBps: 2941,
  quotationsCreated: 8,
  bookingsCreated: 4,
  bookingsCancelled: 1,
  bookedPaise: "30000000",
  collectedPaise: "12295678",
  receivablePaise: "1000000",
});

/** The same rows without the money keys (sensitive.financial_reports not held). */
function withoutMoney(row: BusinessSummaryRow): BusinessSummaryRow {
  const copy: BusinessSummaryRow = { ...row };
  delete copy.bookedPaise;
  delete copy.collectedPaise;
  delete copy.receivablePaise;
  return copy;
}

export const SALES_NO_MONEY = withoutMoney(SALES_WITH_MONEY);
export const OPS_NO_MONEY = withoutMoney(OPS_WITH_MONEY);
export const NO_DEPT_NO_MONEY = withoutMoney(NO_DEPT_WITH_MONEY);
export const TOTAL_NO_MONEY = withoutMoney(TOTAL_WITH_MONEY);

export function businessSummary(
  rows: readonly BusinessSummaryRow[],
  total: BusinessSummaryRow,
  period: { from: string; to: string } = BS_PERIOD,
): BusinessSummary {
  return { from: period.from, to: period.to, asOf: BS_AS_OF, rows: [...rows], total };
}

/** Full response with money: Sales, Operations and the no-department row, then the server's total. */
export const SUMMARY_WITH_MONEY = businessSummary(
  [SALES_WITH_MONEY, OPS_WITH_MONEY, NO_DEPT_WITH_MONEY],
  TOTAL_WITH_MONEY,
);

/** Full response without money. */
export const SUMMARY_NO_MONEY = businessSummary(
  [SALES_NO_MONEY, OPS_NO_MONEY, NO_DEPT_NO_MONEY],
  TOTAL_NO_MONEY,
);

/** A department-scoped caller: only their departments, and no no-department row. */
export const SUMMARY_DEPARTMENT_SCOPED = businessSummary(
  [SALES_WITH_MONEY],
  summaryRow({
    department: null,
    enquiriesCreated: 10,
    enquiriesWon: 4,
    conversionBps: 4000,
    quotationsCreated: 6,
    bookingsCreated: 3,
    bookingsCancelled: 1,
    bookedPaise: "25000000",
    collectedPaise: "12345678",
    receivablePaise: "1000000",
  }),
);
