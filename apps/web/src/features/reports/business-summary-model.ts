import type { BusinessSummary } from "@ghar/contracts";

export const NO_DEPARTMENT_LABEL = "No department";
export const TOTAL_LABEL = "Total";

/** The note under the table. Copy is fixed by the UI spec (ANL-002). */
export const BUSINESS_SUMMARY_NOTE =
  "Records count for their department, by creation date. Booked is accepted booking value; Collected is net cash received in the period (TCS excluded); Receivable is what customers owe today.";

/**
 * True when the response carries the money keys (sensitive.financial_reports). The contract sends the three
 * keys together or not at all, so one present key is enough to show the money columns.
 */
export function summaryCarriesMoney(summary: BusinessSummary): boolean {
  return (
    summary.total.bookedPaise !== undefined ||
    summary.rows.some((row) => row.bookedPaise !== undefined)
  );
}
