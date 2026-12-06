import type { UseQueryResult } from "@tanstack/react-query";
import type { CustomerLookupResponse } from "@ghar/contracts";
import { Link } from "react-router";
import { lookupFailureMessage } from "../messages";
import { RequestAccessForm } from "./request-access-form";

export const RESTRICTED_MESSAGE =
  "This customer already exists and is owned by another team member.";

/**
 * What the lookup says about the number being typed. RESTRICTED carries no details by design: the copy
 * never names the owner, and the only action is to request access (D-062, D-063).
 */
export function PhoneLookupPanel({
  phoneE164,
  lookup,
}: {
  phoneE164: string;
  lookup: UseQueryResult<CustomerLookupResponse, Error>;
}) {
  if (lookup.isPending) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Checking for an existing customer...
      </p>
    );
  }
  if (lookup.isError) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {lookupFailureMessage(lookup.error)}
      </p>
    );
  }
  const result = lookup.data;
  if (result.result === "NOT_FOUND") {
    return (
      <p role="status" className="text-sm text-success">
        No existing customer uses this number.
      </p>
    );
  }
  if (result.result === "VISIBLE") {
    const { customer } = result;
    return (
      <div role="status" className="space-y-2 rounded-md border border-border bg-muted p-3 text-sm">
        <p>
          A customer with this number already exists:{" "}
          <span className="font-medium">{customer.displayName}</span>
          {customer.archived ? " (archived)" : ""}. Owner: {customer.owner.name}.
        </p>
        <Link
          to={`/sales/customers/${customer.id}`}
          className="font-medium text-accent underline-offset-2 hover:underline"
        >
          Open the existing customer
        </Link>
      </div>
    );
  }
  if (result.pendingRequestId !== null) {
    return (
      <div role="status" className="space-y-2 rounded-md border border-border bg-muted p-3 text-sm">
        <p>{RESTRICTED_MESSAGE}</p>
        <p className="font-medium">Access request pending</p>
        <Link
          to="/sales/my-access-requests"
          className="font-medium text-accent underline-offset-2 hover:underline"
        >
          View my access requests
        </Link>
      </div>
    );
  }
  if (result.canRequestAccess) {
    return (
      <div role="status" className="space-y-3 rounded-md border border-border bg-muted p-3 text-sm">
        <p>{RESTRICTED_MESSAGE}</p>
        <RequestAccessForm phoneE164={phoneE164} />
      </div>
    );
  }
  return (
    <div role="status" className="rounded-md border border-border bg-muted p-3 text-sm">
      <p>{RESTRICTED_MESSAGE}</p>
      <p className="mt-1 text-muted-foreground">
        You cannot request access to this customer. Ask your administrator if you need it.
      </p>
    </div>
  );
}
