import { useQuery } from "@tanstack/react-query";
import { idSchema, type EmployeePerformance } from "@ghar/contracts";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { NotFoundState } from "@/components/states/not-found-state";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { toQueryString } from "@/features/customers/api/customers-api";
import { formatPaiseInr } from "@/features/quotations/money";
import { formatCalendarDate } from "@/lib/format-date";
import { performanceApi } from "./api/performance-api";
import { formatConversionBps } from "./format";
import { PERFORMANCE_PATH } from "./paths";
import { resolvePeriod, thisMonth } from "./period";
import { reportKeys } from "./query-keys";
import { showRevenue } from "./revenue";

/** ANL-001 one employee for the same period as the list. Out of scope or unknown answers Not found. */
export function EmployeePerformancePage() {
  const { employeeId = "" } = useParams();
  const user = useAuthenticatedUser();
  const [params] = useSearchParams();
  const [fallback] = useState(() => thisMonth());
  const period = resolvePeriod(params, fallback);
  const validId = idSchema.safeParse(employeeId).success;

  const detail = useQuery({
    queryKey: reportKeys.employeePerformance(employeeId, period.from, period.to),
    queryFn: ({ signal }) => performanceApi.detail(employeeId, period, signal),
    enabled: validId,
  });

  if (!validId) return <NotFoundState />;
  if (detail.isPending) return <LoadingState label="Loading employee performance" />;
  if (detail.isError) {
    return <ApiErrorView error={detail.error} onRetry={() => void detail.refetch()} />;
  }

  const perf: EmployeePerformance = detail.data;
  const backQuery = toQueryString({ from: period.from, to: period.to });

  return (
    <section className="max-w-5xl space-y-6" aria-labelledby="performance-employee-heading">
      <Link to={`${PERFORMANCE_PATH}${backQuery}`} className="text-sm text-accent hover:underline">
        ← Back to team performance
      </Link>
      <header className="space-y-2">
        <p className="text-sm text-muted-foreground">Employee performance</p>
        <h1 id="performance-employee-heading" className="text-2xl font-semibold text-foreground">
          {perf.employee.name}
        </h1>
        <p className="text-sm text-muted-foreground">
          Period: {formatCalendarDate(perf.from)} to {formatCalendarDate(perf.to)}
        </p>
      </header>
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Enquiries" value={perf.enquiries.created} />
        <StatCard label="Won" value={perf.enquiries.won} />
        <StatCard label="Lost" value={perf.enquiries.lost} />
        <StatCard label="Open" value={perf.enquiries.open} />
        <StatCard label="Conversion" value={formatConversionBps(perf.conversionBps)} />
        <StatCard label="Follow-ups done" value={perf.followUps.completed} />
        <StatCard
          label="Overdue follow-ups"
          value={perf.followUps.overdueOpen}
          hint={`As of ${formatCalendarDate(perf.asOf)}`}
        />
        <StatCard label="Quotations" value={perf.quotations.created} />
        <StatCard label="Converted" value={perf.quotations.converted} />
        <StatCard label="Bookings" value={perf.bookings.created} />
        <StatCard label="Cancelled" value={perf.bookings.cancelled} />
        {showRevenue(user, [perf]) && perf.revenuePaise !== undefined ? (
          <StatCard
            label="Revenue"
            value={formatPaiseInr(perf.revenuePaise)}
            hint="Accepted booking value, not cash received"
          />
        ) : null}
      </dl>
      <p className="text-sm text-muted-foreground">
        Figures count records by their current owner, by creation date.
      </p>
    </section>
  );
}

function StatCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <div className="rounded-md border border-border bg-surface p-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums text-foreground">{value}</dd>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
