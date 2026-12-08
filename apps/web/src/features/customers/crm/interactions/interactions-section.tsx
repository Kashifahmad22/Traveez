import { hasPermission, permissionKey } from "@ghar/contracts";
import { useState } from "react";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { formatDateTime } from "@/lib/format-date";
import { crmApi } from "../../api/crm-api";
import { CrmSection } from "../crm-section";
import { CHANNEL_LABELS, DIRECTION_LABELS } from "../crm-labels";
import { crmKeys } from "../crm-query-keys";
import { useCursorList } from "../use-cursor-list";
import { InteractionForm } from "./interaction-form";

/**
 * Interaction log for one customer (CRM-3). Read-only apart from logging a new entry; the section is
 * hidden without crm.view, and the log button shows only with crm.create (the server decides either way).
 */
export function InteractionsSection({ customerId }: { customerId: string }) {
  const user = useAuthenticatedUser();
  const canCreate = hasPermission(user, permissionKey("crm", "create"));
  const [adding, setAdding] = useState(false);
  const { query, items } = useCursorList(crmKeys.interactions(customerId), (cursor, signal) =>
    crmApi.listInteractions(customerId, cursor, signal),
  );

  let body;
  if (query.isPending) {
    body = <LoadingState label="Loading interactions" />;
  } else if (query.isError && items.length === 0) {
    body = <ApiErrorView error={query.error} onRetry={() => void query.refetch()} />;
  } else if (items.length === 0) {
    body = <p className="text-sm text-muted-foreground">No interactions logged yet.</p>;
  } else {
    body = (
      <>
        <ol className="space-y-3">
          {items.map((item) => (
            <li key={item.id} className="rounded-md border border-border bg-surface p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="info">{CHANNEL_LABELS[item.channel]}</Badge>
                <Badge tone="neutral">{DIRECTION_LABELS[item.direction]}</Badge>
              </div>
              <p className="mt-2 whitespace-pre-line text-sm text-foreground">{item.summary}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {item.employee.name} ·{" "}
                <time dateTime={item.occurredAt}>{formatDateTime(item.occurredAt)}</time>
              </p>
            </li>
          ))}
        </ol>
        {query.isFetchNextPageError ? (
          <p role="alert" className="text-sm text-danger">
            Could not load more interactions.
          </p>
        ) : null}
        {query.hasNextPage ? (
          <Button
            variant="outline"
            size="sm"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? "Loading..." : "Show more interactions"}
          </Button>
        ) : null}
      </>
    );
  }

  return (
    <CrmSection
      id="customer-interactions"
      title="Interactions"
      action={
        canCreate && !adding ? (
          <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
            Log interaction
          </Button>
        ) : null
      }
    >
      {adding ? (
        <InteractionForm
          customerId={customerId}
          onDone={() => setAdding(false)}
          onCancel={() => setAdding(false)}
        />
      ) : null}
      {body}
    </CrmSection>
  );
}
