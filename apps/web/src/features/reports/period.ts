import { calendarDateSchema, performanceQuerySchema, type PerformanceQuery } from "@ghar/contracts";
import { todayIst } from "@/features/tasks/ist";

/** An inclusive calendar period, "YYYY-MM-DD" in IST. Dates are only compared and shifted, never summed. */
export interface Period {
  from: string;
  to: string;
}

export interface PeriodErrors {
  from?: string;
  to?: string;
}

const RANGE_MESSAGES: Readonly<Record<string, string>> = {
  "Before from": "To must not be before From.",
  "At most 366 days": "Choose at most 366 days.",
};

/** Month to date: the 1st of the IST month through today (IST). */
export function thisMonth(now: Date = new Date()): Period {
  const today = todayIst(now);
  return { from: `${today.slice(0, 8)}01`, to: today };
}

/** The whole previous IST calendar month. Date.UTC rolls month 0 back into the previous year. */
export function lastMonth(now: Date = new Date()): Period {
  const today = todayIst(now);
  const year = Number(today.slice(0, 4));
  const monthIndex = Number(today.slice(5, 7)) - 1;
  const first = new Date(Date.UTC(year, monthIndex - 1, 1));
  const last = new Date(Date.UTC(year, monthIndex, 0));
  return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) };
}

/**
 * Client-side check with the contract's performanceQuerySchema (the API checks the same rules).
 * Returns the query when valid, or the copy for each field.
 */
export function validatePeriod(
  from: string,
  to: string,
): { ok: true; query: PerformanceQuery } | { ok: false; errors: PeriodErrors } {
  const errors: PeriodErrors = {};
  if (!calendarDateSchema.safeParse(from).success) errors.from = "Enter a valid From date.";
  if (!calendarDateSchema.safeParse(to).success) errors.to = "Enter a valid To date.";
  if (errors.from || errors.to) return { ok: false, errors };

  const parsed = performanceQuerySchema.safeParse({ from, to });
  if (parsed.success) return { ok: true, query: parsed.data };
  const issue = parsed.error.issues[0];
  errors.to = (issue && RANGE_MESSAGES[issue.message]) ?? "Choose a valid date range.";
  return { ok: false, errors };
}

/** The period in the URL (?from&to) when it is valid; otherwise the fallback (month to date). */
export function resolvePeriod(params: URLSearchParams, fallback: Period): Period {
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  return validatePeriod(from, to).ok ? { from, to } : fallback;
}
