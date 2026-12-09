import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  hasPermission,
  permissionKey,
  type EnquiryDetail,
  type ItinerarySummary,
} from "@ghar/contracts";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { tripDatesText } from "@/features/enquiries/trip-text";
import { itinerariesApi } from "../api/itineraries-api";
import { optionHeading } from "../labels";
import { itineraryMutationMessage } from "../messages";
import { itineraryEditorPath } from "../paths";
import { itineraryKeys } from "../query-keys";
import { CreateItineraryDialog } from "../create/create-itinerary-dialog";

/**
 * "Itineraries" on an enquiry: every option, oldest first, labelled "Option A – <title>". Visible only with
 * itineraries.view (cosmetic; the API checks each request). Creating and duplicating need itineraries.create.
 */
export function EnquiryItinerariesSection({ enquiry }: { enquiry: EnquiryDetail }) {
  const user = useAuthenticatedUser();
  const canView = hasPermission(user, permissionKey("itineraries", "view"));
  const canCreate = hasPermission(user, permissionKey("itineraries", "create"));
  const [includeArchived, setIncludeArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  if (!canView) return null;

  return (
    <section aria-labelledby="enquiry-itineraries-heading" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="enquiry-itineraries-heading" className="text-lg font-semibold text-foreground">
          Itineraries
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(event) => setIncludeArchived(event.target.checked)}
            />
            Show archived
          </label>
          {canCreate ? (
            <Button
              type="button"
              onClick={() => setCreating(true)}
              disabled={enquiry.archived}
              aria-describedby={enquiry.archived ? "itinerary-create-hint" : undefined}
            >
              New itinerary
            </Button>
          ) : null}
        </div>
      </div>
      {enquiry.archived ? (
        <p id="itinerary-create-hint" className="text-sm text-muted-foreground">
          This enquiry is archived, so its itineraries cannot be changed.
        </p>
      ) : null}
      <OptionList enquiryId={enquiry.id} includeArchived={includeArchived} canCreate={canCreate} />
      {creating ? (
        <CreateItineraryDialog enquiry={enquiry} onClose={() => setCreating(false)} />
      ) : null}
    </section>
  );
}

function OptionList({
  enquiryId,
  includeArchived,
  canCreate,
}: {
  enquiryId: string;
  includeArchived: boolean;
  canCreate: boolean;
}) {
  const list = useQuery({
    queryKey: itineraryKeys.list(enquiryId, includeArchived),
    queryFn: ({ signal }) => itinerariesApi.listForEnquiry(enquiryId, includeArchived, signal),
    placeholderData: keepPreviousData,
  });

  if (list.isError) {
    return <ApiErrorView error={list.error} onRetry={() => void list.refetch()} />;
  }
  if (list.isPending || !list.data) {
    return <LoadingState label="Loading itinerary options" />;
  }
  const items = list.data.items;
  if (items.length === 0) {
    return (
      <div className="rounded-md border border-dashed border-border bg-surface p-6 text-center">
        <p className="text-sm text-foreground">No itinerary options yet.</p>
        {canCreate ? (
          <p className="mt-1 text-sm text-muted-foreground">
            Use New itinerary to build the first option for this enquiry.
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <ul className="grid gap-3" aria-label="Itinerary options">
      {items.map((option) => (
        <OptionCard key={option.id} option={option} canCreate={canCreate} />
      ))}
    </ul>
  );
}

function OptionCard({ option, canCreate }: { option: ItinerarySummary; canCreate: boolean }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const duplicate = useMutation({
    mutationFn: () => itinerariesApi.duplicate(option.id),
    onSuccess: (copy) => {
      void queryClient.invalidateQueries({ queryKey: itineraryKeys.lists });
      queryClient.setQueryData(itineraryKeys.detail(copy.id), copy);
      navigate(itineraryEditorPath(copy.id));
    },
  });
  const heading = optionHeading(option);

  return (
    <li className="rounded-md border border-border bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={itineraryEditorPath(option.id)}
              className="font-medium text-accent hover:underline"
            >
              {heading}
            </Link>
            {option.archived ? <Badge tone="neutral">Archived</Badge> : null}
          </div>
          <p className="text-sm text-muted-foreground">
            {tripDatesText({
              travelStart: option.travelStart,
              travelEnd: option.travelEnd,
              nights: option.nights,
            })}{" "}
            · {option.dayCount} {option.dayCount === 1 ? "day" : "days"}
          </p>
          {option.destinations.length > 0 ? (
            <p className="text-sm text-muted-foreground">{option.destinations.join(", ")}</p>
          ) : null}
        </div>
        {canCreate && !option.archived ? (
          <div className="flex flex-col items-end gap-1">
            <Button
              type="button"
              variant="outline"
              disabled={duplicate.isPending}
              aria-label={`Duplicate ${heading} as new option`}
              onClick={() => duplicate.mutate()}
            >
              {duplicate.isPending ? "Duplicating..." : "Duplicate as new option"}
            </Button>
            {duplicate.isError ? (
              <p role="alert" className="text-sm text-danger">
                {itineraryMutationMessage(duplicate.error)}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}
