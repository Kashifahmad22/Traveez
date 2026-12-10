import { useInfiniteQuery } from "@tanstack/react-query";
import type { DueInstalmentsPage } from "@ghar/contracts";
import { useState } from "react";
import { Link } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Tabs } from "@/components/ui/tabs";
import { BOOKINGS_PATH } from "@/features/bookings/paths";
import { formatPaiseInr } from "@/features/quotations/money";
import { formatCalendarDate } from "@/lib/format-date";
import { schedulesApi } from "../api/schedules-api";
import { INSTALMENT_STATE_LABELS, INSTALMENT_STATE_TONES, WITHIN_DAYS_CHOICES } from "../labels";
import { scheduleKeys } from "../query-keys";

type DueFilter = "overdue" | "upcoming";
const FILTER_TABS = [
  { id: "overdue", label: "Overdue" },
  { id: "upcoming", label: "Upcoming" },
] as const;
const OVERDUE_WINDOW_DAYS = 7;

/**
 * Finance's due list (FIN-002, D-080): open instalments of non-cancelled bookings in the caller's scope. Overdue
 * or upcoming within a chosen window. Every row and figure is the API's; nothing is recomputed here.
 */
export function InstalmentsDuePage() {
  const [filter, setFilter] = useState<DueFilter>("overdue");
  const [withinDays, setWithinDays] = useState<number>(WITHIN_DAYS_CHOICES[0]);
  const windowDays = filter === "upcoming" ? withinDays : OVERDUE_WINDOW_DAYS;

  const due = useInfiniteQuery({
    queryKey: scheduleKeys.due(filter, windowDays),
    queryFn: ({ pageParam, signal }) =>
      schedulesApi.due({ filter, withinDays: windowDays, cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: DueInstalmentsPage) => last.nextCursor ?? undefined,
  });

  const pages = due.data?.pages ?? [];
  const items = pages.flatMap((page) => page.items);
  const today = pages[0]?.today;

  return (
    <section aria-labelledby="due-heading" className="max-w-6xl space-y-4">
      <div className="space-y-1">
        <h1 id="due-heading" className="text-2xl font-semibold text-foreground">
          Due and overdue instalments
        </h1>
        {today ? (
          <p className="text-sm text-muted-foreground">
            As of today, {formatCalendarDate(today)} (IST).
          </p>
        ) : null}
      </div>

      <Tabs
        idPrefix="due"
        label="Instalment status"
        tabs={FILTER_TABS}
        value={filter}
        onValueChange={(next) => setFilter(next)}
      >
        {filter === "upcoming" ? (
          <div className="mb-4 max-w-xs space-y-2">
            <Label htmlFor="due-within">Due within</Label>
            <Select
              id="due-within"
              value={String(withinDays)}
              onChange={(event) => setWithinDays(Number(event.target.value))}
            >
              {WITHIN_DAYS_CHOICES.map((days) => (
                <option key={days} value={days}>
                  Next {days} days
                </option>
              ))}
            </Select>
          </div>
        ) : null}

        {due.isPending ? <LoadingState label="Loading instalments" /> : null}
        {due.isError && items.length === 0 ? (
          <ApiErrorView error={due.error} onRetry={() => void due.refetch()} />
        ) : null}
        {due.isSuccess && items.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {filter === "overdue"
              ? "No overdue instalments."
              : `No instalments due in the next ${withinDays} days.`}
          </p>
        ) : null}
        {items.length > 0 ? <DueTable filter={filter} items={items} /> : null}
        {due.isError && items.length > 0 ? (
          <p role="alert" className="mt-3 text-sm text-danger">
            Could not load more instalments.
          </p>
        ) : null}
        {due.hasNextPage ? (
          <div className="mt-4">
            <Button
              variant="outline"
              size="sm"
              disabled={due.isFetchingNextPage}
              onClick={() => void due.fetchNextPage()}
            >
              {due.isFetchingNextPage ? "Loading..." : "Load more"}
            </Button>
          </div>
        ) : null}
      </Tabs>
    </section>
  );
}

type DueItem = DueInstalmentsPage["items"][number];

function DueTable({ filter, items }: { filter: DueFilter; items: readonly DueItem[] }) {
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full min-w-[48rem] text-left text-sm">
        <caption className="sr-only">
          {filter === "overdue" ? "Overdue instalments" : "Upcoming instalments"}
        </caption>
        <thead className="bg-muted text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Booking
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Customer
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Instalment
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Due date
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Remaining
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Days overdue
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Status
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={`${item.bookingId}-${item.seq}`} className="border-t border-border align-top">
              <td className="px-3 py-2">
                <Link
                  to={`${BOOKINGS_PATH}/${encodeURIComponent(item.bookingId)}`}
                  className="font-medium text-accent hover:underline"
                >
                  {item.bookingNumber}
                </Link>
              </td>
              <td className="px-3 py-2 text-foreground">{item.customerName}</td>
              <td className="px-3 py-2">
                <span className="text-foreground">
                  {item.seq}. {item.label}
                </span>
                <span className="block text-xs text-muted-foreground">
                  of {formatPaiseInr(item.amountPaise)}
                </span>
              </td>
              <td className="px-3 py-2 whitespace-nowrap">
                <time dateTime={item.dueDate}>{formatCalendarDate(item.dueDate)}</time>
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {formatPaiseInr(item.remainingPaise)}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {filter === "overdue" ? item.daysOverdue : "Not yet due"}
              </td>
              <td className="px-3 py-2">
                <Badge tone={INSTALMENT_STATE_TONES[item.state]}>
                  {INSTALMENT_STATE_LABELS[item.state]}
                </Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
