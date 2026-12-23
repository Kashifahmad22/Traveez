import {
  calendarDateSchema,
  financeExportQuerySchema,
  type FinanceExportQuery,
} from "@ghar/contracts";
import { todayIst } from "@/features/tasks/ist";

export interface DateRangeErrors {
  from?: string;
  to?: string;
}

/**
 * The financial year (1 April to 31 March, IST) that contains `today`, as its first day "YYYY-04-01".
 * Dates are IST calendar dates, so the browser's zone does not matter.
 */
export function financialYearStart(today: string): string {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const startYear = month >= 4 ? year : year - 1;
  return `${startYear}-04-01`;
}

/** Default range: 1 April of the current financial year to today (IST). */
export function defaultDateRange(now: Date = new Date()): { from: string; to: string } {
  const today = todayIst(now);
  return { from: financialYearStart(today), to: today };
}

const RANGE_MESSAGES: Readonly<Record<string, string>> = {
  "Before from": "To must not be before From.",
  "At most 366 days": "Choose at most 366 days.",
};

/**
 * Client-side check with the contract's financeExportQuerySchema. Returns the query when valid, or the
 * copy for each field. The API still validates the same rules.
 */
export function validateDateRange(
  from: string,
  to: string,
): { ok: true; query: FinanceExportQuery } | { ok: false; errors: DateRangeErrors } {
  const errors: DateRangeErrors = {};
  if (!calendarDateSchema.safeParse(from).success) errors.from = "Enter a valid From date.";
  if (!calendarDateSchema.safeParse(to).success) errors.to = "Enter a valid To date.";
  if (errors.from || errors.to) return { ok: false, errors };

  const parsed = financeExportQuerySchema.safeParse({ from, to });
  if (parsed.success) return { ok: true, query: parsed.data };
  const issue = parsed.error.issues[0];
  errors.to = (issue && RANGE_MESSAGES[issue.message]) ?? "Choose a valid date range.";
  return { ok: false, errors };
}
