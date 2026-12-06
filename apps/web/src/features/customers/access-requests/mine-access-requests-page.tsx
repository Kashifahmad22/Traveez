import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CustomerAccessRequest } from "@ghar/contracts";
import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { formatDate } from "@/lib/format-date";
import { customersApi } from "../api/customers-api";
import { PageNav } from "../components/page-nav";
import { displayPhone, REQUEST_STATUS_LABELS } from "../labels";
import { customerMutationMessage } from "../messages";
import { customerKeys } from "../query-keys";

const PAGE_SIZE = 25;
const STATUS_TONES: Record<CustomerAccessRequest["status"], BadgeTone> = {
  PENDING: "warning",
  APPROVED: "success",
  REJECTED: "danger",
  CANCELLED: "neutral",
};

function pageFrom(params: URLSearchParams): number {
  const page = Number(params.get("page"));
  return Number.isInteger(page) && page >= 1 ? page : 1;
}

/** The caller's own access requests. Status only; the customer id appears once approved. */
export function MyAccessRequestsPage() {
  const [params, setParams] = useSearchParams();
  const page = pageFrom(params);
  const query = { page, pageSize: PAGE_SIZE };
  const queryClient = useQueryClient();
  const [cancelling, setCancelling] = useState<CustomerAccessRequest | undefined>();
  const [message, setMessage] = useState<string | undefined>();
  const list = useQuery({
    queryKey: customerKeys.mine(query),
    queryFn: ({ signal }) => customersApi.listMine(query, signal),
    placeholderData: keepPreviousData,
  });
  const cancel = useMutation({
    mutationFn: (requestId: string) => customersApi.cancelRequest(requestId),
    onSuccess: () => {
      setCancelling(undefined);
      setMessage("Request cancelled.");
      void queryClient.invalidateQueries({ queryKey: customerKeys.all });
    },
  });

  let body: ReactNode;
  if (list.isError) body = <ApiErrorView error={list.error} onRetry={() => void list.refetch()} />;
  else if (list.isPending) body = <LoadingState label="Loading access requests" />;
  else if (list.data.items.length === 0) {
    body = (
      <p
        role="status"
        className="rounded-md border border-border bg-surface p-6 text-center text-sm text-muted-foreground"
      >
        You have not asked for access to any customer.
      </p>
    );
  } else {
    body = (
      <div className="space-y-4">
        <div className="overflow-x-auto rounded-md border border-border bg-surface">
          <table className="w-full min-w-[720px] text-left text-sm">
            <caption className="sr-only">My access requests</caption>
            <thead className="bg-muted text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Phone
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Requested
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Status
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Decision
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((request) => (
                <tr key={request.id} className="border-t border-border">
                  <td className="px-3 py-2 whitespace-nowrap">{displayPhone(request.phoneE164)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{formatDate(request.createdAt)}</td>
                  <td className="px-3 py-2">
                    <Badge tone={STATUS_TONES[request.status]}>
                      {REQUEST_STATUS_LABELS[request.status]}
                    </Badge>
                  </td>
                  <td className="px-3 py-2">
                    {request.decidedAt ? formatDate(request.decidedAt) : "—"}
                    {request.decisionNote ? (
                      <p className="text-xs text-muted-foreground">{request.decisionNote}</p>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {request.status === "PENDING" ? (
                      <Button variant="outline" size="sm" onClick={() => setCancelling(request)}>
                        Cancel request
                      </Button>
                    ) : null}
                    {request.status === "APPROVED" && request.customerId ? (
                      <Link
                        to={`/sales/customers/${request.customerId}`}
                        className="font-medium text-accent underline-offset-2 hover:underline"
                      >
                        Open customer
                      </Link>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <PageNav
          page={list.data.page}
          pageSize={PAGE_SIZE}
          total={list.data.total}
          onPage={(next) =>
            setParams((prev) => {
              const copy = new URLSearchParams(prev);
              copy.set("page", String(next));
              return copy;
            })
          }
        />
      </div>
    );
  }

  return (
    <section className="max-w-5xl space-y-6" aria-labelledby="my-requests-heading">
      <h1 id="my-requests-heading" className="text-2xl font-semibold text-foreground">
        My access requests
      </h1>
      {message ? (
        <p role="status" className="text-sm text-success">
          {message}
        </p>
      ) : null}
      <div
        aria-busy={list.isPlaceholderData ? true : undefined}
        className={list.isPlaceholderData ? "opacity-60" : undefined}
      >
        {body}
      </div>
      {cancelling ? (
        <Dialog
          open
          onClose={() => setCancelling(undefined)}
          title="Cancel this request?"
          description="You can ask again later if you still need access."
        >
          <div className="space-y-4">
            {cancel.isError ? (
              <p role="alert" className="text-sm text-danger">
                {customerMutationMessage(cancel.error)}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setCancelling(undefined)}>
                Keep request
              </Button>
              <Button disabled={cancel.isPending} onClick={() => cancel.mutate(cancelling.id)}>
                {cancel.isPending ? "Cancelling..." : "Cancel request"}
              </Button>
            </div>
          </div>
        </Dialog>
      ) : null}
    </section>
  );
}
