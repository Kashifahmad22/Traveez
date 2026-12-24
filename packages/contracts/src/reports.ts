/**
 * ANL-001: employee performance (D-097). Orchestrator-owned. First Phase 6 report.
 *
 *   GET /employees/:id/performance?from&to   [reports.view] → employeePerformanceSchema
 *   GET /reports/employee-performance?from&to [reports.view] → employeePerformanceListSchema
 *
 * Scope (EMPLOYEE_ACCESS §7, AC-16): the employee must be inside the caller's reports.view record scope,
 * resolved with the employee scope rule (apps/api/src/access/employee-scope.ts): own / assigned → only
 * themselves; department → themselves and employees whose primary department is one of the caller's;
 * all → the organisation. Outside it, missing, malformed or foreign-organisation ids: identical 404
 * (AC-16). The list returns one row per employee in scope, active or not (ordered by name, then id); at
 * most PERFORMANCE_MAX_ROWS (422 `report_too_large` beyond). Query keys other than from/to → 400.
 *
 * Period: calendar dates in Asia/Kolkata, inclusive, at most 366 days. `asOf` is today (IST) for the
 * snapshot figure (overdue open follow-ups).
 *
 * Attribution (provisional, the owner may ask for a different rule later):
 *   - Enquiries, quotations and bookings count for their CURRENT owner (ownerId), as every list and the
 *     dashboard do; a reassignment moves the record and its figures to the new owner.
 *   - Archived records count (the report is about work done in the period; lists hide archived records).
 *   - Too many rows: 422 BUSINESS_RULE_VIOLATION with field error code `report_too_large`, as other rules.
 *   - Cohort by creation date: enquiries.created = enquiries owned by the employee created in the period;
 *     won / lost / open = those of them whose status is now WON / LOST / any other.
 *     conversionBps = won × 10 000 / created, rounded half away from zero; null when created = 0.
 *   - quotations.created = quotations owned and created in the period; converted = those with a booking.
 *   - bookings.created = bookings owned and created in the period; cancelled = those now CANCELLED.
 *   - followUps.completed = tasks the employee completed (completedById) in the period, any type;
 *     followUps.overdueOpen = tasks assigned to the employee, still OPEN, due before the start of asOf.
 *   - revenuePaise (only with sensitive.financial_reports; ABSENT otherwise, never null): Σ totalPaise of
 *     bookings.created that are not CANCELLED. Accepted selling totals, not cash: no payment, cost or margin.
 *
 * Reads only; not audited (no sensitive data without the key; the key's revenue is an aggregate).
 */
import { z } from "zod";
import { calendarDateSchema } from "./common.js";
import type { CrmRoute } from "./crm.js";
import { employeeRefSchema } from "./customers.js";
import { nonNegativePaiseSchema } from "./money.js";

export const PERFORMANCE_MAX_ROWS = 500;
const MAX_RANGE_DAYS = 366;
const dayNumber = (d: string) =>
  Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86_400_000;

export const performanceQuerySchema = z
  .strictObject({ from: calendarDateSchema, to: calendarDateSchema })
  .superRefine((q, ctx) => {
    if (q.to < q.from) ctx.addIssue({ code: "custom", path: ["to"], message: "Before from" });
    else if (dayNumber(q.to) - dayNumber(q.from) + 1 > MAX_RANGE_DAYS)
      ctx.addIssue({ code: "custom", path: ["to"], message: "At most 366 days" });
  });
export type PerformanceQuery = z.infer<typeof performanceQuerySchema>;

const count = z.number().int().min(0);

export const employeePerformanceSchema = z.strictObject({
  employee: employeeRefSchema,
  from: calendarDateSchema,
  to: calendarDateSchema,
  asOf: calendarDateSchema,
  enquiries: z.strictObject({ created: count, open: count, won: count, lost: count }),
  conversionBps: z.number().int().min(0).max(10_000).nullable(),
  followUps: z.strictObject({ completed: count, overdueOpen: count }),
  quotations: z.strictObject({ created: count, converted: count }),
  bookings: z.strictObject({ created: count, cancelled: count }),
  /** sensitive.financial_reports only; absent otherwise. */
  revenuePaise: nonNegativePaiseSchema.optional(),
});
export type EmployeePerformance = z.infer<typeof employeePerformanceSchema>;

export const employeePerformanceListSchema = z.strictObject({
  from: calendarDateSchema,
  to: calendarDateSchema,
  asOf: calendarDateSchema,
  items: z.array(employeePerformanceSchema).max(PERFORMANCE_MAX_ROWS),
});
export type EmployeePerformanceList = z.infer<typeof employeePerformanceListSchema>;

/** Keys that must never appear in a performance response without sensitive.financial_reports. */
export const PERFORMANCE_FINANCIAL_KEY = /(paise|revenue|amount|total|margin|cost|profit)/i;

export const REPORT_ROUTES: readonly CrmRoute[] = Object.freeze([
  { method: "GET", path: "/employees/:id/performance", permission: "reports.view" },
  { method: "GET", path: "/reports/employee-performance", permission: "reports.view" },
]);
