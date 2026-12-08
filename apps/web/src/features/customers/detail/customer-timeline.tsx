import { useInfiniteQuery, type QueryKey } from "@tanstack/react-query";
import type { TimelineResult } from "@ghar/contracts";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format-date";
import { customersApi } from "../api/customers-api";
import { customerKeys } from "../query-keys";
import { describeTimelineItem } from "./timeline-describe";

export type TimelineLoader = (
  cursor: string | undefined,
  signal: AbortSignal,
) => Promise<TimelineResult>;

/**
 * Activity list for a record (customer 360 or enquiry), newest first as the API orders it. Every item is
 * already filtered by the server for this caller; nothing is hidden, unhidden or recomputed here.
 */
export function TimelineList({
  headingId,
  heading,
  queryKey,
  load,
}: {
  headingId: string;
  heading: string;
  queryKey: QueryKey;
  load: TimelineLoader;
}) {
  const timeline = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam, signal }) => load(pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = timeline.data?.pages.flatMap((page) => page.items) ?? [];

  let body;
  if (timeline.isPending) {
    body = <LoadingState label="Loading activity" />;
  } else if (timeline.isError && items.length === 0) {
    body = <ApiErrorView error={timeline.error} onRetry={() => void timeline.refetch()} />;
  } else if (items.length === 0) {
    body = <p className="text-sm text-muted-foreground">No activity yet.</p>;
  } else {
    body = (
      <>
        <ol className="space-y-3">
          {items.map((item) => (
            <li key={item.id} className="rounded-md border border-border bg-surface p-3">
              <p className="text-sm text-foreground">{describeTimelineItem(item)}</p>
              <p className="text-xs text-muted-foreground">
                {item.actor ? item.actor.name : "System"} ·{" "}
                <time dateTime={item.occurredAt}>{formatDateTime(item.occurredAt)}</time>
              </p>
            </li>
          ))}
        </ol>
        {timeline.isFetchNextPageError ? (
          <p role="alert" className="text-sm text-danger">
            Could not load more activity.
          </p>
        ) : null}
        {timeline.hasNextPage ? (
          <Button
            variant="outline"
            size="sm"
            disabled={timeline.isFetchingNextPage}
            onClick={() => void timeline.fetchNextPage()}
          >
            {timeline.isFetchingNextPage ? "Loading…" : "Show more"}
          </Button>
        ) : null}
      </>
    );
  }

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <h2 id={headingId} className="text-lg font-semibold text-foreground">
        {heading}
      </h2>
      {body}
    </section>
  );
}

/** Customer 360 timeline (CRM-2-FE, D-068). Version in the key: any change to the customer reloads it. */
export function CustomerTimeline({ customerId, version }: { customerId: string; version: number }) {
  return (
    <TimelineList
      headingId="customer-activity-heading"
      heading="Activity"
      queryKey={customerKeys.timeline(customerId, version)}
      load={(cursor, signal) => customersApi.timeline(customerId, cursor, signal)}
    />
  );
}
