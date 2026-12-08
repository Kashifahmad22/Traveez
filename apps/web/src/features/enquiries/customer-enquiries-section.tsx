import { useQuery } from "@tanstack/react-query";
import { enquiryListQuerySchema, hasPermission, permissionKey } from "@ghar/contracts";
import { Link } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { CrmSection } from "@/features/customers/crm/crm-section";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { enquiriesApi } from "./api/enquiries-api";
import { EnquiryBadges } from "./list/enquiry-results";
import { enquiryKeys } from "./query-keys";
import { destinationsText, tripDatesText } from "./trip-text";

const SECTION_PAGE_SIZE = 10;

/**
 * Enquiries of one customer on the customer page. Hidden without enquiries.view; the server scopes the list
 * and `total` counts only what the caller may see. "New enquiry" opens the form with the customer fixed.
 */
export function CustomerEnquiriesSection({ customerId }: { customerId: string }) {
  const user = useAuthenticatedUser();
  const canView = hasPermission(user, permissionKey("enquiries", "view"));
  const canCreate = hasPermission(user, permissionKey("enquiries", "create"));
  const query = enquiryListQuerySchema.parse({
    customerId,
    page: 1,
    pageSize: SECTION_PAGE_SIZE,
    sort: "-updatedAt",
  });

  const list = useQuery({
    queryKey: enquiryKeys.list(query),
    queryFn: ({ signal }) => enquiriesApi.list(query, signal),
    enabled: canView,
  });

  if (!canView) return null;

  const action = canCreate ? (
    <Button asChild variant="outline" size="sm">
      <Link to={`/sales/enquiries/new?customerId=${encodeURIComponent(customerId)}`}>
        New enquiry
      </Link>
    </Button>
  ) : null;

  let body;
  if (list.isPending) {
    body = <LoadingState label="Loading enquiries" />;
  } else if (list.isError) {
    body = <ApiErrorView error={list.error} onRetry={() => void list.refetch()} />;
  } else if (list.data.items.length === 0) {
    body = <p className="text-sm text-muted-foreground">No enquiries for this customer yet.</p>;
  } else {
    const { items, total } = list.data;
    body = (
      <>
        <ul aria-label="Enquiries for this customer" className="space-y-3">
          {items.map((enquiry) => (
            <li key={enquiry.id} className="rounded-md border border-border bg-surface p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <Link
                  to={`/sales/enquiries/${enquiry.id}`}
                  className="font-medium text-accent underline-offset-2 hover:underline"
                >
                  {destinationsText(enquiry.destinations)}
                </Link>
                <EnquiryBadges enquiry={enquiry} />
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {tripDatesText(enquiry)} · Owner: {enquiry.owner.name}
              </p>
            </li>
          ))}
        </ul>
        {total > items.length ? (
          <Link
            to={`/sales/enquiries?customerId=${encodeURIComponent(customerId)}`}
            className="text-sm text-accent hover:underline"
          >
            View all {total} enquiries
          </Link>
        ) : null}
      </>
    );
  }

  return (
    <CrmSection id="customer-enquiries" title="Enquiries" action={action}>
      {body}
    </CrmSection>
  );
}
