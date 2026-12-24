import type { EmployeePerformance, EmployeePerformanceList } from "@ghar/contracts";

/** Valid RFC 9562 UUIDs (version 7, variant 8). */
export const PERF_RIYA = "01970000-0000-7000-8000-0000000000a1";
export const PERF_DEV = "01970000-0000-7000-8000-0000000000a2";
export const PERF_OUT_OF_SCOPE = "01970000-0000-7000-8000-0000000000a3";

export const PERIOD_DEC = { from: "2026-12-01", to: "2026-12-24" } as const;
export const AS_OF = "2026-12-24";

type Overrides = Partial<Omit<EmployeePerformance, "employee">> & {
  employeeId?: string;
  name?: string;
};

/**
 * One employee's figures as the API would return them. Values are server output in the tests; the browser
 * never derives them. Pass `revenuePaise` only for a caller with sensitive.financial_reports.
 */
export function performanceRow(overrides: Overrides = {}): EmployeePerformance {
  const { employeeId = PERF_RIYA, name = "Riya Sharma", ...rest } = overrides;
  return {
    employee: { employeeId, name },
    from: PERIOD_DEC.from,
    to: PERIOD_DEC.to,
    asOf: AS_OF,
    enquiries: { created: 20, open: 5, won: 8, lost: 7 },
    conversionBps: 4000,
    followUps: { completed: 14, overdueOpen: 2 },
    quotations: { created: 9, converted: 4 },
    bookings: { created: 4, cancelled: 1 },
    ...rest,
  };
}

export function performanceList(
  items: readonly EmployeePerformance[],
  period: { from: string; to: string } = PERIOD_DEC,
): EmployeePerformanceList {
  return { from: period.from, to: period.to, asOf: AS_OF, items: [...items] };
}
