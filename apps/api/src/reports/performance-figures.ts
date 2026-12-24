/**
 * Figure assembly of the employee performance report (ANL-001, D-097). Counts come from the grouped
 * queries of PerformanceService; this file only folds them into one row per employee and shapes the
 * response for the caller's audience. Revenue is attached only when the caller holds
 * sensitive.financial_reports (the key is absent otherwise, never null).
 */
import { type EmployeePerformance, employeePerformanceSchema } from "@ghar/contracts";
import { ratioBps } from "@ghar/money";

export interface PerformanceCounts {
  enquiriesCreated: number;
  enquiriesOpen: number;
  enquiriesWon: number;
  enquiriesLost: number;
  followUpsCompleted: number;
  followUpsOverdueOpen: number;
  quotationsCreated: number;
  quotationsConverted: number;
  bookingsCreated: number;
  bookingsCancelled: number;
  /** Σ totalPaise of the bookings created in the period that are not CANCELLED. */
  revenuePaise: bigint;
}

export function emptyCounts(): PerformanceCounts {
  return {
    enquiriesCreated: 0,
    enquiriesOpen: 0,
    enquiriesWon: 0,
    enquiriesLost: 0,
    followUpsCompleted: 0,
    followUpsOverdueOpen: 0,
    quotationsCreated: 0,
    quotationsConverted: 0,
    bookingsCreated: 0,
    bookingsCancelled: 0,
    revenuePaise: 0n,
  };
}

/** won × 10 000 / created, half away from zero (@ghar/money); null when nothing was created. */
export function conversionBps(won: number, created: number): number | null {
  const bps = ratioBps(BigInt(won), BigInt(created));
  return bps === null ? null : Number(bps);
}

export interface PerformanceRowInput {
  employee: { id: string; name: string };
  period: { from: string; to: string; asOf: string };
  counts: PerformanceCounts;
  includeRevenue: boolean;
}

/** Per-audience serializer of one employee row. */
export function toEmployeePerformance(input: PerformanceRowInput): EmployeePerformance {
  const c = input.counts;
  return employeePerformanceSchema.parse({
    employee: { employeeId: input.employee.id, name: input.employee.name },
    from: input.period.from,
    to: input.period.to,
    asOf: input.period.asOf,
    enquiries: {
      created: c.enquiriesCreated,
      open: c.enquiriesOpen,
      won: c.enquiriesWon,
      lost: c.enquiriesLost,
    },
    conversionBps: conversionBps(c.enquiriesWon, c.enquiriesCreated),
    followUps: { completed: c.followUpsCompleted, overdueOpen: c.followUpsOverdueOpen },
    quotations: { created: c.quotationsCreated, converted: c.quotationsConverted },
    bookings: { created: c.bookingsCreated, cancelled: c.bookingsCancelled },
    ...(input.includeRevenue ? { revenuePaise: c.revenuePaise.toString() } : {}),
  });
}
