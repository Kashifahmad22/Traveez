import { useQuery, useQueryClient } from "@tanstack/react-query";
import { idSchema } from "@ghar/contracts";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { ForbiddenState } from "@/components/states/forbidden-state";
import { LoadingState } from "@/components/states/loading-state";
import { NotFoundState } from "@/components/states/not-found-state";
import { customersApi } from "@/features/customers/api/customers-api";
import { customerKeys } from "@/features/customers/query-keys";
import { enquiriesApi } from "../api/enquiries-api";
import { ENQUIRY_ARCHIVED_MESSAGE } from "../enquiry-messages";
import { enquiryKeys } from "../query-keys";
import { EnquiryForm } from "./enquiry-form";
import type { CustomerRef } from "./customer-picker";

/** New enquiry. `?customerId=` (from a customer page) fixes the customer, shown read-only. */
export function CreateEnquiryPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const rawCustomer = params.get("customerId");
  const customerId = idSchema.safeParse(rawCustomer).success
    ? (rawCustomer ?? undefined)
    : undefined;
  const prefill = useQuery({
    queryKey: customerKeys.detail(customerId ?? ""),
    queryFn: ({ signal }) => customersApi.get(customerId ?? "", signal),
    enabled: customerId !== undefined,
  });

  if (rawCustomer !== null && customerId === undefined) return <NotFoundState />;
  if (customerId !== undefined && prefill.isPending)
    return <LoadingState label="Loading customer" />;
  if (customerId !== undefined && prefill.isError) {
    return <ApiErrorView error={prefill.error} onRetry={() => void prefill.refetch()} />;
  }

  const customer: CustomerRef | undefined =
    customerId !== undefined && prefill.data
      ? { id: prefill.data.id, displayName: prefill.data.displayName }
      : undefined;

  return (
    <section className="max-w-3xl space-y-6" aria-labelledby="new-enquiry-heading">
      <Link to="/sales/enquiries" className="text-sm text-accent hover:underline">
        ← Back to enquiries
      </Link>
      <h1 id="new-enquiry-heading" className="text-2xl font-semibold text-foreground">
        New enquiry
      </h1>
      <EnquiryForm
        {...(customer ? { prefillCustomer: customer } : {})}
        onSaved={(saved) => void navigate(`/sales/enquiries/${saved.id}`)}
        onCancel={() =>
          void navigate(customer ? `/sales/customers/${customer.id}` : "/sales/enquiries")
        }
      />
    </section>
  );
}

/** Edit an enquiry. The server's allowedActions decide whether the form is offered at all. */
export function EditEnquiryPage() {
  const { enquiryId = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const validId = idSchema.safeParse(enquiryId).success;
  const detail = useQuery({
    queryKey: enquiryKeys.detail(enquiryId),
    queryFn: ({ signal }) => enquiriesApi.get(enquiryId, signal),
    enabled: validId,
  });

  if (!validId) return <NotFoundState />;
  if (detail.isPending) return <LoadingState label="Loading enquiry" />;
  if (detail.isError) {
    return <ApiErrorView error={detail.error} onRetry={() => void detail.refetch()} />;
  }

  const enquiry = detail.data;
  const back = `/sales/enquiries/${enquiry.id}`;
  if (enquiry.archived) {
    return (
      <section className="max-w-3xl space-y-4">
        <Link to={back} className="text-sm text-accent hover:underline">
          ← Back to enquiry
        </Link>
        <p role="status" className="text-sm text-muted-foreground">
          {ENQUIRY_ARCHIVED_MESSAGE}
        </p>
      </section>
    );
  }
  if (!enquiry.allowedActions.includes("edit")) return <ForbiddenState />;

  return (
    <section className="max-w-3xl space-y-6" aria-labelledby="edit-enquiry-heading">
      <Link to={back} className="text-sm text-accent hover:underline">
        ← Back to enquiry
      </Link>
      <h1 id="edit-enquiry-heading" className="text-2xl font-semibold text-foreground">
        Edit enquiry
      </h1>
      <EnquiryForm
        key={enquiry.version}
        enquiry={enquiry}
        onSaved={(saved) => {
          queryClient.setQueryData(enquiryKeys.detail(saved.id), saved);
          void navigate(`/sales/enquiries/${saved.id}`);
        }}
        onCancel={() => void navigate(back)}
      />
    </section>
  );
}
