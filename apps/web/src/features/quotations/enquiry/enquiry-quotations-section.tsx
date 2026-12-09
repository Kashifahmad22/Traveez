import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  hasPermission,
  permissionKey,
  type EnquiryDetail,
  type ItinerarySummary,
  type QuotationSummary,
} from "@ghar/contracts";
import { Link, useNavigate } from "react-router";
import { formatDateTime } from "@/lib/format-date";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { itinerariesApi } from "@/features/itineraries/api/itineraries-api";
import { optionHeading } from "@/features/itineraries/labels";
import { itineraryKeys } from "@/features/itineraries/query-keys";
import { quotationsApi } from "../api/quotations-api";
import { quotationMutationMessage } from "../messages";
import { quotationPath } from "../paths";
import { formatPaiseInr } from "../money";
import { quotationKeys } from "../query-keys";
import { StateBadge } from "../detail/version-view";

/**
 * "Quotations" on an enquiry: every quotation for it, and a "Create quotation" button for each active itinerary
 * option that has none yet. Visible only with quotations.view; creating needs quotations.create (the API checks each request).
 */
export function EnquiryQuotationsSection({ enquiry }: { enquiry: EnquiryDetail }) {
  const user = useAuthenticatedUser();
  const canView = hasPermission(user, permissionKey("quotations", "view"));
  const canCreate = hasPermission(user, permissionKey("quotations", "create"));
  const canViewItineraries = hasPermission(user, permissionKey("itineraries", "view"));
  if (!canView) return null;

  return (
    <section aria-labelledby="enquiry-quotations-heading" className="space-y-4">
      <h2 id="enquiry-quotations-heading" className="text-lg font-semibold text-foreground">
        Quotations
      </h2>
      <QuotationList
        enquiry={enquiry}
        canCreate={canCreate && canViewItineraries}
        canViewItineraries={canViewItineraries}
      />
    </section>
  );
}

function QuotationList({
  enquiry,
  canCreate,
  canViewItineraries,
}: {
  enquiry: EnquiryDetail;
  canCreate: boolean;
  canViewItineraries: boolean;
}) {
  const quotations = useQuery({
    queryKey: quotationKeys.list(enquiry.id),
    queryFn: ({ signal }) => quotationsApi.listForEnquiry(enquiry.id, signal),
    placeholderData: keepPreviousData,
  });
  const options = useQuery({
    queryKey: itineraryKeys.list(enquiry.id, false),
    queryFn: ({ signal }) => itinerariesApi.listForEnquiry(enquiry.id, false, signal),
    enabled: canViewItineraries && canCreate,
  });

  if (quotations.isError)
    return <ApiErrorView error={quotations.error} onRetry={() => void quotations.refetch()} />;
  if (quotations.isPending || !quotations.data) return <LoadingState label="Loading quotations" />;

  const items = quotations.data.items;
  const quoted = new Set(items.map((q) => q.itineraryId));
  const openOptions =
    canCreate && !enquiry.archived && options.data
      ? options.data.items.filter((o) => !o.archived && !quoted.has(o.id))
      : [];

  return (
    <div className="space-y-4">
      {items.length === 0 ? (
        <div className="rounded-md border border-dashed border-border bg-surface p-6 text-center">
          <p className="text-sm text-foreground">No quotations yet.</p>
          {canCreate ? (
            <p className="mt-1 text-sm text-muted-foreground">
              Create one from an itinerary option below.
            </p>
          ) : null}
        </div>
      ) : (
        <ul className="grid gap-3" aria-label="Quotations">
          {items.map((quotation) => (
            <QuotationRow key={quotation.id} quotation={quotation} />
          ))}
        </ul>
      )}
      {openOptions.length > 0 ? <CreateOptions options={openOptions} /> : null}
      {options.isError && canCreate ? (
        <ApiErrorView error={options.error} onRetry={() => void options.refetch()} />
      ) : null}
    </div>
  );
}

function QuotationRow({ quotation }: { quotation: QuotationSummary }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-border bg-surface p-4">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={quotationPath(quotation.id)}
            className="font-medium text-accent hover:underline"
          >
            {quotation.number}
          </Link>
          <StateBadge state={quotation.state} />
        </div>
        <p className="text-sm text-muted-foreground">{optionHeadingFor(quotation)}</p>
      </div>
      <div className="text-right text-sm">
        <p className="font-medium text-foreground">
          {quotation.grandTotalPaise === null
            ? "Not priced"
            : formatPaiseInr(quotation.grandTotalPaise)}
        </p>
        <p className="text-muted-foreground">Updated {formatDateTime(quotation.updatedAt)}</p>
      </div>
    </li>
  );
}

function optionHeadingFor(quotation: QuotationSummary): string {
  return optionHeading({ optionNo: quotation.itineraryOptionNo, title: quotation.itineraryTitle });
}

function CreateOptions({ options }: { options: ItinerarySummary[] }) {
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium text-foreground">Create a quotation for an option</h3>
      <ul className="grid gap-2" aria-label="Options without a quotation">
        {options.map((option) => (
          <CreateOptionRow key={option.id} option={option} />
        ))}
      </ul>
    </div>
  );
}

function CreateOptionRow({ option }: { option: ItinerarySummary }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const heading = optionHeading(option);
  const create = useMutation({
    mutationFn: () => quotationsApi.create(option.id),
    onSuccess: (quotation) => {
      void queryClient.invalidateQueries({ queryKey: quotationKeys.all });
      queryClient.setQueryData(quotationKeys.detail(quotation.id), quotation);
      navigate(quotationPath(quotation.id));
    },
  });
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-surface p-3">
      <span className="text-sm text-foreground">{heading}</span>
      <div className="flex flex-col items-end gap-1">
        <Button
          type="button"
          variant="outline"
          disabled={create.isPending}
          aria-label={`Create quotation for ${heading}`}
          onClick={() => create.mutate(undefined)}
        >
          {create.isPending ? "Creating..." : "Create quotation"}
        </Button>
        {create.isError ? (
          <p role="alert" className="text-sm text-danger">
            {quotationMutationMessage(create.error)}
          </p>
        ) : null}
      </div>
    </li>
  );
}
