import { useQuery } from "@tanstack/react-query";
import { hasPermission, idSchema, permissionKey } from "@ghar/contracts";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { NotFoundState } from "@/components/states/not-found-state";
import { Badge } from "@/components/ui/badge";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { customersApi } from "../api/customers-api";
import { customerKeys } from "../query-keys";
import { AssignmentHistorySection } from "../history/assignment-history-section";
import { LIFECYCLE_LABELS, TYPE_LABELS } from "../labels";
import { CustomerCrmSections } from "../crm/customer-crm-sections";
import { CustomerEditForm } from "./customer-edit-form";
import { CustomerActions } from "./customer-actions";
import { CustomerDetailsView } from "./customer-details-view";
import { CustomerTimeline } from "./customer-timeline";
import { CustomerEnquiriesSection } from "@/features/enquiries/customer-enquiries-section";
import { TaskPanel } from "@/features/tasks/panel/task-panel";

/**
 * One customer. A missing or out-of-scope id shows the same not-found state (the API answers 404 for both).
 * The action buttons follow the server's allowedActions only.
 */
export function CustomerDetailPage() {
  const { customerId = "" } = useParams();
  const validId = idSchema.safeParse(customerId).success;
  const [editing, setEditing] = useState(false);
  const user = useAuthenticatedUser();
  const canViewHistory = hasPermission(user, permissionKey("customers", "view"));
  const detail = useQuery({
    queryKey: customerKeys.detail(customerId),
    queryFn: ({ signal }) => customersApi.get(customerId, signal),
    enabled: validId,
  });

  if (!validId) return <NotFoundState />;
  if (detail.isPending) return <LoadingState label="Loading customer" />;
  if (detail.isError) {
    return <ApiErrorView error={detail.error} onRetry={() => void detail.refetch()} />;
  }

  const customer = detail.data;
  return (
    <section className="max-w-5xl space-y-6" aria-labelledby="customer-heading">
      <Link to="/sales/customers" className="text-sm text-accent hover:underline">
        ← Back to customers
      </Link>
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 id="customer-heading" className="text-2xl font-semibold text-foreground">
            {customer.displayName}
          </h1>
          <Badge tone="info">{TYPE_LABELS[customer.type]}</Badge>
          <Badge tone="neutral">{LIFECYCLE_LABELS[customer.lifecycle]}</Badge>
          {customer.archived ? <Badge tone="warning">Archived</Badge> : null}
        </div>
        <p className="text-sm text-muted-foreground">Owner: {customer.owner.name}</p>
      </header>

      {editing ? (
        <CustomerEditForm
          key={customer.version}
          customer={customer}
          onDone={() => setEditing(false)}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <>
          <CustomerActions customer={customer} onEdit={() => setEditing(true)} />
          <CustomerDetailsView customer={customer} />
        </>
      )}
      <CustomerEnquiriesSection customerId={customer.id} />
      <CustomerCrmSections customerId={customer.id} />
      <TaskPanel link={{ customerId: customer.id }} sectionId="customer-tasks" />
      {canViewHistory ? (
        <AssignmentHistorySection
          headingId="customer-history-heading"
          queryKey={customerKeys.history(customer.id)}
          load={(signal) => customersApi.assignmentHistory(customer.id, signal)}
        />
      ) : null}
      <CustomerTimeline customerId={customer.id} version={customer.version} />
    </section>
  );
}
