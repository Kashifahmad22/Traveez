import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { formatCalendarDate } from "@/lib/format-date";
import { ApiError } from "@/lib/api/errors";
import { performanceApi } from "./api/performance-api";
import { PeriodPicker } from "./period-picker";
import { PerformanceTable } from "./performance-table";
import { thisMonth, resolvePeriod, type Period } from "./period";
import { showRevenue } from "./revenue";
import { reportKeys } from "./query-keys";

export const PERFORMANCE_NOTE =
  "Figures count records by their current owner, by creation date. Revenue is accepted booking value, not cash received.";

/** ANL-001 team performance: one row per employee the caller may see. The period lives in the URL. */
export function PerformanceListPage() {
  const user = useAuthenticatedUser();
  const [params, setParams] = useSearchParams();
  const [fallback] = useState(() => thisMonth());
  const period = resolvePeriod(params, fallback);

  const list = useQuery({
    queryKey: reportKeys.performance(period.from, period.to),
    queryFn: ({ signal }) => performanceApi.list({ from: period.from, to: period.to }, signal),
  });

  function applyPeriod(next: Period) {
    setParams({ from: next.from, to: next.to });
  }

  // A 400 is a bad range: the API's message sits near the picker, not in the table area.
  const rangeError =
    list.error instanceof ApiError && list.error.status === 400 ? list.error.message : undefined;

  let body: ReactNode;
  if (list.isPending) {
    body = <LoadingState label="Loading team performance" />;
  } else if (list.isError) {
    body = rangeError ? null : (
      <ApiErrorView error={list.error} onRetry={() => void list.refetch()} />
    );
  } else if (list.data.items.length === 0) {
    body = (
      <p role="status" className="p-6 text-sm text-muted-foreground">
        No employees to show for this period.
      </p>
    );
  } else {
    const rows = list.data.items;
    body = (
      <section className="space-y-3" aria-labelledby="performance-table-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="performance-table-heading" className="text-lg font-semibold text-foreground">
            Employee performance
          </h2>
          <p className="text-sm text-muted-foreground">
            Period: {formatCalendarDate(list.data.from)} to {formatCalendarDate(list.data.to)}
          </p>
        </div>
        <PerformanceTable rows={rows} period={period} withRevenue={showRevenue(user, rows)} />
        <p className="text-sm text-muted-foreground">{PERFORMANCE_NOTE}</p>
        <p className="text-xs text-muted-foreground">
          Overdue follow-ups are open tasks due before {formatCalendarDate(list.data.asOf)} (IST).
        </p>
      </section>
    );
  }

  return (
    <section className="max-w-7xl space-y-6" aria-labelledby="performance-heading">
      <h1 id="performance-heading" className="text-2xl font-semibold text-foreground">
        Team performance
      </h1>
      <PeriodPicker
        key={`${period.from}|${period.to}`}
        period={period}
        onApply={applyPeriod}
        serverError={rangeError}
      />
      {body}
    </section>
  );
}
