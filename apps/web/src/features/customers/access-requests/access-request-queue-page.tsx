import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  CUSTOMER_ACCESS_REQUEST_STATUSES,
  customerAccessRequestStatusSchema,
  type CustomerAccessRequestReview,
} from "@ghar/contracts";
import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { formatDate } from "@/lib/format-date";
import { customersApi } from "../api/customers-api";
import { PageNav } from "../components/page-nav";
import { displayPhone, REQUEST_STATUS_LABELS } from "../labels";
import { customerKeys } from "../query-keys";
import { ReviewDialog } from "./review-dialog";

const PAGE_SIZE = 25;
const STATUS_TONES: Record<CustomerAccessRequestReview["status"], BadgeTone> = {
  PENDING: "warning",
  APPROVED: "success",
  REJECTED: "danger",
  CANCELLED: "neutral",
};

/** Reviewer queue: the owner, or anyone whose customers.assign scope covers the customer. Default PENDING. */
export function AccessRequestQueuePage() {
  const [params, setParams] = useSearchParams();
  const parsedStatus = customerAccessRequestStatusSchema.safeParse(params.get("status"));
  const status = parsedStatus.success ? parsedStatus.data : "PENDING";
  const pageParam = Number(params.get("page"));
  const page = Number.isInteger(pageParam) && pageParam >= 1 ? pageParam : 1;
  const query = { page, pageSize: PAGE_SIZE, status };
  const [review, setReview] = useState<
    { mode: "approve" | "reject"; request: CustomerAccessRequestReview } | undefined
  >();
  const [message, setMessage] = useState<string | undefined>();
  const list = useQuery({
    queryKey: customerKeys.queue(query),
    queryFn: ({ signal }) => customersApi.listQueue(query, signal),
    placeholderData: keepPreviousData,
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
        No access requests with this status.
      </p>
    );
  } else {
    body = (
      <div className="space-y-4">
        <div className="overflow-x-auto rounded-md border border-border bg-surface">
          <table className="w-full min-w-[880px] text-left text-sm">
            <caption className="sr-only">Access requests</caption>
            <thead className="bg-muted text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Requested by
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Customer
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Reason
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Requested
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Status
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((request) => (
                <tr key={request.id} className="border-t border-border align-top">
                  <td className="px-3 py-2">{request.requester.name}</td>
                  <td className="px-3 py-2">
                    {request.customer.displayName}
                    <p className="text-xs text-muted-foreground">
                      {displayPhone(request.customer.phoneE164)} · Owner{" "}
                      {request.customer.owner.name}
                    </p>
                  </td>
                  <td className="px-3 py-2 max-w-xs">{request.reason}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{formatDate(request.createdAt)}</td>
                  <td className="px-3 py-2">
                    <Badge tone={STATUS_TONES[request.status]}>
                      {REQUEST_STATUS_LABELS[request.status]}
                    </Badge>
                    {request.decisionNote ? (
                      <p className="mt-1 text-xs text-muted-foreground">{request.decisionNote}</p>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-right">
                    {request.status === "PENDING" ? (
                      <span className="inline-flex gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          aria-label={`Approve request from ${request.requester.name}`}
                          onClick={() => setReview({ mode: "approve", request })}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          aria-label={`Reject request from ${request.requester.name}`}
                          onClick={() => setReview({ mode: "reject", request })}
                        >
                          Reject
                        </Button>
                      </span>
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
    <section className="max-w-6xl space-y-6" aria-labelledby="access-queue-heading">
      <h1 id="access-queue-heading" className="text-2xl font-semibold text-foreground">
        Access requests
      </h1>
      <div className="max-w-xs space-y-2">
        <Label htmlFor="queue-status">Status</Label>
        <Select
          id="queue-status"
          value={status}
          onChange={(event) =>
            setParams(() => {
              const next = new URLSearchParams();
              if (event.target.value !== "PENDING") next.set("status", event.target.value);
              return next;
            })
          }
        >
          {CUSTOMER_ACCESS_REQUEST_STATUSES.map((value) => (
            <option key={value} value={value}>
              {REQUEST_STATUS_LABELS[value]}
            </option>
          ))}
        </Select>
      </div>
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
      {review ? (
        <ReviewDialog
          mode={review.mode}
          request={review.request}
          onClose={() => setReview(undefined)}
          onDone={(text) => {
            setReview(undefined);
            setMessage(text);
          }}
        />
      ) : null}
    </section>
  );
}
