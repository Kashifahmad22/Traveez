/**
 * ANL-002: business summary for the owner's monthly review (D-098). Orchestrator-owned.
 *
 *   GET /reports/business-summary?from&to  [reports.view at department or all scope] → businessSummarySchema
 *
 * Reach: reports.view `all` → every department of the organisation plus a "no department" row
 * (department null) for records without one; `department` → only the caller's departments (no
 * "no department" row). `own` / `assigned` → 403 FORBIDDEN naming reports.view (a per-person report is
 * ANL-001). Query: performanceQuerySchema (from/to, IST, inclusive, ≤366 days; other keys → 400).
 * Rows are ordered by department name, the no-department row last; departments with nothing to report
 * still appear (zeros). `total` is the server's sum over the returned rows (department null).
 *
 * A record belongs to a department through its own departmentId (the owner's primary department,
 * following transfers), as every list does. Archived records count (as ANL-001).
 *
 * Counts (cohort by creation date in the period, as ANL-001):
 *   enquiriesCreated, enquiriesWon (of those, status now WON), conversionBps = won × 10 000 / created
 *   (half away from zero; null when created = 0), quotationsCreated, bookingsCreated, bookingsCancelled
 *   (of those, now CANCELLED).
 *
 * Money (only with sensitive.financial_reports; the three keys are ABSENT otherwise, never null):
 *   bookedPaise      Σ totalPaise of bookingsCreated that are not CANCELLED (accepted selling value).
 *   collectedPaise   cash movement in the period, as the receipts register counts it (FIN-005): Σ amount of
 *                    payments that became RECEIVED with receivedOn in the period − Σ refunds with returnedOn
 *                    in the period − Σ reversals recorded in the period (IST date). Any booking of the
 *                    department, whenever created. TCS is excluded (not revenue, D-096). May be negative.
 *   receivablePaise  as of `asOf`: Σ outstanding of every non-cancelled booking of the department (total −
 *                    net received, never below zero per booking), whenever created.
 * No cost, margin or profit here (ANL-003, behind sensitive.margins / sensitive.profit).
 * Reads only; not audited.
 */
import { z } from "zod";
import { calendarDateSchema, idSchema } from "./common.js";
import type { CrmRoute } from "./crm.js";
import { minorUnitsSchema, nonNegativePaiseSchema } from "./money.js";

const count = z.number().int().min(0);
const MONEY_KEYS = ["bookedPaise", "collectedPaise", "receivablePaise"] as const;

export const businessSummaryRowSchema = z
  .strictObject({
    /** Null: records without a department (all scope only), and the total row. */
    department: z.strictObject({ departmentId: idSchema, name: z.string().min(1) }).nullable(),
    enquiriesCreated: count,
    enquiriesWon: count,
    conversionBps: z.number().int().min(0).max(10_000).nullable(),
    quotationsCreated: count,
    bookingsCreated: count,
    bookingsCancelled: count,
    bookedPaise: nonNegativePaiseSchema.optional(),
    collectedPaise: minorUnitsSchema.optional(),
    receivablePaise: nonNegativePaiseSchema.optional(),
  })
  .superRefine((r, ctx) => {
    const present = MONEY_KEYS.filter((k) => r[k] !== undefined).length;
    if (present !== 0 && present !== MONEY_KEYS.length)
      ctx.addIssue({ code: "custom", message: "Money figures come all together or not at all" });
  });
export type BusinessSummaryRow = z.infer<typeof businessSummaryRowSchema>;

export const businessSummarySchema = z.strictObject({
  from: calendarDateSchema,
  to: calendarDateSchema,
  asOf: calendarDateSchema,
  rows: z.array(businessSummaryRowSchema),
  total: businessSummaryRowSchema,
});
export type BusinessSummary = z.infer<typeof businessSummarySchema>;

/** Keys that must never appear in a business summary without sensitive.financial_reports. */
export const BUSINESS_SUMMARY_MONEY_KEY =
  /(paise|revenue|amount|booked|collected|receivable|margin|cost|profit)/i;

export const BUSINESS_SUMMARY_ROUTES: readonly CrmRoute[] = Object.freeze([
  { method: "GET", path: "/reports/business-summary", permission: "reports.view" },
]);
