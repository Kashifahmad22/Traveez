/**
 * Figure assembly of the business summary (ANL-002, D-098). The grouped queries of BusinessSummaryService
 * produce one SummaryCounts per department (and one for records without a department); this file folds
 * them into the total row and shapes each row for the caller's audience. The money keys are attached only
 * when the caller holds sensitive.financial_reports (absent otherwise, never null). Pure, unit-tested in
 * test/reports-business-summary.spec.ts.
 */
import { type BusinessSummaryRow, businessSummaryRowSchema } from "@ghar/contracts";
import { conversionBps } from "./performance-figures";

export interface SummaryCounts {
  enquiriesCreated: number;
  enquiriesWon: number;
  quotationsCreated: number;
  bookingsCreated: number;
  bookingsCancelled: number;
  /** Σ totalPaise of the bookings created in the period that are not CANCELLED. */
  bookedPaise: bigint;
  /** Net cash in the period as the receipts register counts it (TCS excluded). May be negative. */
  collectedPaise: bigint;
  /** Σ max(0, total − net received) over the non-cancelled bookings, as of today. */
  receivablePaise: bigint;
}

export function emptySummaryCounts(): SummaryCounts {
  return {
    enquiriesCreated: 0,
    enquiriesWon: 0,
    quotationsCreated: 0,
    bookingsCreated: 0,
    bookingsCancelled: 0,
    bookedPaise: 0n,
    collectedPaise: 0n,
    receivablePaise: 0n,
  };
}

/** Σ of the given rows' counts (the total row is the server sum of the returned rows). */
export function sumSummaryCounts(parts: readonly SummaryCounts[]): SummaryCounts {
  const out = emptySummaryCounts();
  for (const c of parts) {
    out.enquiriesCreated += c.enquiriesCreated;
    out.enquiriesWon += c.enquiriesWon;
    out.quotationsCreated += c.quotationsCreated;
    out.bookingsCreated += c.bookingsCreated;
    out.bookingsCancelled += c.bookingsCancelled;
    out.bookedPaise += c.bookedPaise;
    out.collectedPaise += c.collectedPaise;
    out.receivablePaise += c.receivablePaise;
  }
  return out;
}

export interface SummaryRowInput {
  department: { departmentId: string; name: string } | null;
  counts: SummaryCounts;
  includeMoney: boolean;
}

/** Per-audience serializer of one row (department null: records without a department, and the total). */
export function toSummaryRow(input: SummaryRowInput): BusinessSummaryRow {
  const c = input.counts;
  return businessSummaryRowSchema.parse({
    department: input.department,
    enquiriesCreated: c.enquiriesCreated,
    enquiriesWon: c.enquiriesWon,
    conversionBps: conversionBps(c.enquiriesWon, c.enquiriesCreated),
    quotationsCreated: c.quotationsCreated,
    bookingsCreated: c.bookingsCreated,
    bookingsCancelled: c.bookingsCancelled,
    ...(input.includeMoney
      ? {
          bookedPaise: c.bookedPaise.toString(),
          collectedPaise: c.collectedPaise.toString(),
          receivablePaise: c.receivablePaise.toString(),
        }
      : {}),
  });
}
