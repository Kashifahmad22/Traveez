import { useQuery, type QueryKey } from "@tanstack/react-query";
import type { AssignmentHistory } from "@ghar/contracts";
import type { ReactNode } from "react";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { AssignmentHistoryTable } from "./assignment-history-table";

export interface AssignmentHistorySectionProps {
  headingId: string;
  queryKey: QueryKey;
  /** Loads the record's history (customers.view or enquiries.view on the server). */
  load: (signal: AbortSignal) => Promise<AssignmentHistory>;
}

/**
 * Assignment history on a customer or enquiry (CRM-6). The page already needs the view key; the API
 * answers 404 for a record outside the caller's scope, which the error view shows as not found.
 */
export function AssignmentHistorySection({
  headingId,
  queryKey,
  load,
}: AssignmentHistorySectionProps) {
  const history = useQuery({
    queryKey,
    queryFn: ({ signal }) => load(signal),
  });

  let body: ReactNode;
  if (history.isPending) {
    body = <LoadingState label="Loading assignment history" />;
  } else if (history.isError) {
    body = <ApiErrorView error={history.error} onRetry={() => void history.refetch()} />;
  } else if (history.data.items.length === 0) {
    body = (
      <p
        role="status"
        className="rounded-md border border-border bg-surface p-4 text-sm text-muted-foreground"
      >
        No assignment history yet.
      </p>
    );
  } else {
    body = <AssignmentHistoryTable items={history.data.items} />;
  }

  return (
    <section aria-labelledby={headingId} className="space-y-3 border-t border-border pt-6">
      <h2 id={headingId} className="text-lg font-semibold text-foreground">
        Assignment history
      </h2>
      <p className="text-sm text-muted-foreground">
        Who owned this record and who had shared access, newest first.
      </p>
      {body}
    </section>
  );
}
