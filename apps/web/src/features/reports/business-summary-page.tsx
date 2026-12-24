import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { ApiError } from "@/lib/api/errors";
import { formatCalendarDate } from "@/lib/format-date";
import { businessSummaryApi } from "./api/business-summary-api";
import { BusinessSummaryTable } from "./business-summary-table";
import { BUSINESS_SUMMARY_NOTE, summaryCarriesMoney } from "./business-summary-model";
import { PeriodPicker } from "./period-picker";
import { resolvePeriod, thisMonth, type Period } from "./period";
import { reportKeys } from "./query-keys";

/** ANL-002 business summary by department. The period lives in the URL. Scope is checked by the API. */
export function BusinessSummaryPage() {
  const [params, setParams] = useSearchParams();
  const [fallback] = useState(() => thisMonth());
  const period = resolvePeriod(params, fallback);

  const summary = useQuery({
    queryKey: reportKeys.businessSummary(period.from, period.to),
    queryFn: ({ signal }) => businessSummaryApi.get({ from: period.from, to: period.to }, signal),
  });

  function applyPeriod(next: Period) {
    setParams({ from: next.from, to: next.to });
  }

  // A 400 is a bad range: the API's message sits near the picker, not in the table area.
  const rangeError =
    summary.error instanceof ApiError && summary.error.status === 400
      ? summary.error.message
      : undefined;

  let body: ReactNode;
  if (summary.isPending) {
    body = <LoadingState label="Loading business summary" />;
  } else if (summary.isError) {
    body = rangeError ? null : (
      <ApiErrorView error={summary.error} onRetry={() => void summary.refetch()} />
    );
  } else if (summary.data.rows.length === 0) {
    body = (
      <p role="status" className="p-6 text-sm text-muted-foreground">
        No departments to show for this period.
      </p>
    );
  } else {
    const data = summary.data;
    body = (
      <section className="space-y-3" aria-labelledby="business-table-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="business-table-heading" className="text-lg font-semibold text-foreground">
            Business summary by department
          </h2>
          <p className="text-sm text-muted-foreground">
            Period: {formatCalendarDate(data.from)} to {formatCalendarDate(data.to)}
          </p>
        </div>
        <BusinessSummaryTable summary={data} withMoney={summaryCarriesMoney(data)} />
        <p className="text-sm text-muted-foreground">{BUSINESS_SUMMARY_NOTE}</p>
      </section>
    );
  }

  return (
    <section className="max-w-7xl space-y-6" aria-labelledby="business-summary-heading">
      <h1 id="business-summary-heading" className="text-2xl font-semibold text-foreground">
        Business summary
      </h1>
      <PeriodPicker
        key={`${period.from}|${period.to}`}
        idPrefix="business"
        period={period}
        onApply={applyPeriod}
        serverError={rangeError}
      />
      {body}
    </section>
  );
}
