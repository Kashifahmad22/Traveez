import { useInfiniteQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { ErrorState } from "@/components/states/error-state";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { adminApi } from "../api/admin-api";
import { OwnerGate } from "../shared/owner-gate";
import { adminKeys } from "../query-keys";
import { AuditEventList } from "./audit-event-list";
import { AuditFilterBar } from "./audit-filter-bar";
import {
  AUDIT_PAGE_SIZE,
  dateRangeError,
  parseAuditFilters,
  toAuditQuery,
  withAuditFilters,
} from "./audit-model";

/** Owner-only audit log (D-046). The API enforces the owner check; OwnerGate only avoids the request. */
export function AuditLogPage() {
  return (
    <OwnerGate>
      <AuditLogContent />
    </OwnerGate>
  );
}

function AuditLogContent() {
  const [params, setParams] = useSearchParams();
  const filters = parseAuditFilters(params);
  const rangeError = dateRangeError(filters);
  const query = toAuditQuery(filters);

  const events = useInfiniteQuery({
    queryKey: adminKeys.audit(query),
    queryFn: ({ pageParam, signal }) =>
      adminApi.listAuditEvents({ ...query, cursor: pageParam, limit: AUDIT_PAGE_SIZE }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: rangeError === undefined,
  });

  const items = events.data?.pages.flatMap((page) => page.items) ?? [];

  let results;
  if (rangeError) {
    results = (
      <p role="status" className="text-sm text-muted-foreground">
        Choose a valid date range to see events.
      </p>
    );
  } else if (events.isPending) {
    results = <LoadingState label="Loading audit events" />;
  } else if (events.isError && items.length === 0) {
    results = <ApiErrorView error={events.error} onRetry={() => void events.refetch()} />;
  } else if (items.length === 0) {
    results = (
      <p
        role="status"
        className="rounded-md border border-border bg-surface p-6 text-center text-sm text-muted-foreground"
      >
        No audit events match these filters.
      </p>
    );
  } else {
    results = (
      <div className="space-y-4">
        <AuditEventList events={items} />
        {events.isError ? (
          <ErrorState
            message="Could not load more events."
            onRetry={() => void events.fetchNextPage()}
          />
        ) : null}
        {events.hasNextPage ? (
          <div className="flex justify-center">
            <Button
              variant="outline"
              disabled={events.isFetchingNextPage}
              onClick={() => void events.fetchNextPage()}
            >
              {events.isFetchingNextPage ? "Loading..." : "Load more"}
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <section className="max-w-6xl space-y-6" aria-labelledby="audit-heading">
      <div className="space-y-1">
        <h1 id="audit-heading" className="text-2xl font-semibold text-foreground">
          Audit log
        </h1>
        <p className="text-sm text-muted-foreground">
          Owner only. Events are shown as the system recorded them, newest first.
        </p>
      </div>
      <AuditFilterBar
        filters={filters}
        rangeError={rangeError}
        onPatch={(patch) => setParams((prev) => withAuditFilters(prev, patch), { replace: true })}
        onClear={() => setParams(new URLSearchParams(), { replace: true })}
      />
      {results}
    </section>
  );
}
