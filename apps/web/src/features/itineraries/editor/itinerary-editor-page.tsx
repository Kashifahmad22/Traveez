import { useQuery, useQueryClient } from "@tanstack/react-query";
import { idSchema, type ItineraryDetail } from "@ghar/contracts";
import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { NotFoundState } from "@/components/states/not-found-state";
import { Badge } from "@/components/ui/badge";
import { tripDatesText } from "@/features/enquiries/trip-text";
import { itinerariesApi, type ReplaceDaysInput } from "../api/itineraries-api";
import { itineraryMutationMessage } from "../messages";
import { optionHeading } from "../labels";
import { enquiryPath } from "../paths";
import { itineraryKeys } from "../query-keys";
import { DayPlanEditor } from "./day-plan-editor";
import { HeaderForm } from "./header-form";
import { LifecycleControls } from "./lifecycle-controls";
import { OptionSwitcher } from "./option-switcher";
import { SaveAsTemplateControl } from "../templates/save-as-template";

/**
 * One option's editor at /trips/itineraries/:id. A missing, out-of-scope or malformed id shows the not-found
 * state. The detail is not refetched on focus, so a background refresh never replaces what the user is typing.
 */
export function ItineraryEditorPage() {
  const { itineraryId = "" } = useParams();
  const queryClient = useQueryClient();
  const [generation, setGeneration] = useState(0);
  const validId = idSchema.safeParse(itineraryId).success;
  const detail = useQuery({
    queryKey: itineraryKeys.detail(itineraryId),
    queryFn: ({ signal }) => itinerariesApi.get(itineraryId, signal),
    enabled: validId,
    refetchOnWindowFocus: false,
  });

  if (!validId) return <NotFoundState />;
  if (detail.isPending) return <LoadingState label="Loading itinerary" />;
  if (detail.isError) {
    return <ApiErrorView error={detail.error} onRetry={() => void detail.refetch()} />;
  }

  /** "Reload latest": fetch the saved version, then remount the editor so its drafts start from it. */
  async function reloadLatest() {
    await queryClient.invalidateQueries({ queryKey: itineraryKeys.detail(itineraryId) });
    setGeneration((g) => g + 1);
  }

  return (
    <ItineraryEditor
      key={`${detail.data.id}:${generation}`}
      itinerary={detail.data}
      onReload={reloadLatest}
    />
  );
}

function ItineraryEditor({
  itinerary,
  onReload,
}: {
  itinerary: ItineraryDetail;
  onReload: () => void;
}) {
  const queryClient = useQueryClient();
  const [dirty, setDirty] = useState({ header: false, days: false });
  const readOnly = itinerary.archived || !itinerary.allowedActions.includes("edit");
  const anyDirty = dirty.header || dirty.days;
  const onHeaderDirty = useCallback(
    (value: boolean) => setDirty((d) => ({ ...d, header: value })),
    [],
  );
  const onDaysDirty = useCallback((value: boolean) => setDirty((d) => ({ ...d, days: value })), []);
  /** Saves the whole plan and refreshes the cached option and the enquiry's option lists. */
  const saveDays = useCallback(
    async (body: ReplaceDaysInput) => {
      const updated = await itinerariesApi.replaceDays(itinerary.id, body);
      queryClient.setQueryData(itineraryKeys.detail(updated.id), updated);
      void queryClient.invalidateQueries({ queryKey: itineraryKeys.lists });
      return updated;
    },
    [itinerary.id, queryClient],
  );

  useEffect(() => {
    if (!anyDirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [anyDirty]);

  return (
    <section className="max-w-5xl space-y-6" aria-labelledby="itinerary-heading">
      <Link to={enquiryPath(itinerary.enquiryId)} className="text-sm text-accent hover:underline">
        ← Back to enquiry
      </Link>
      <OptionSwitcher enquiryId={itinerary.enquiryId} currentId={itinerary.id} />
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 id="itinerary-heading" className="text-2xl font-semibold text-foreground">
            {optionHeading(itinerary)}
          </h1>
          {itinerary.archived ? <Badge tone="neutral">Archived</Badge> : null}
        </div>
        <p className="text-sm text-muted-foreground">
          {tripDatesText(itinerary)} · {itinerary.dayCount}{" "}
          {itinerary.dayCount === 1 ? "day" : "days"} · Owner: {itinerary.owner.name}
        </p>
      </header>

      <div className="flex flex-wrap items-start gap-2">
        <LifecycleControls itinerary={itinerary} />
        <SaveAsTemplateControl itinerary={itinerary} />
      </div>
      {itinerary.archived ? (
        <p role="status" className="text-sm text-muted-foreground">
          This option is archived. Restore it to make changes.
        </p>
      ) : readOnly ? (
        <p role="status" className="text-sm text-muted-foreground">
          You can view this option but not change it.
        </p>
      ) : null}
      {anyDirty ? (
        <p role="status" className="text-sm font-medium text-warning">
          You have unsaved changes.
        </p>
      ) : null}

      <HeaderForm
        itinerary={itinerary}
        readOnly={readOnly}
        onDirtyChange={onHeaderDirty}
        onReload={onReload}
      />
      <DayPlanEditor
        days={itinerary.days}
        version={itinerary.version}
        readOnly={readOnly}
        onDirtyChange={onDaysDirty}
        onReload={onReload}
        save={saveDays}
        errorMessage={itineraryMutationMessage}
      />
    </section>
  );
}
