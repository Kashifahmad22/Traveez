import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  archiveItineraryRequestSchema,
  restoreItineraryRequestSchema,
  type ItineraryDetail,
} from "@ghar/contracts";
import { useState } from "react";
import { useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import { ReasonDialog } from "@/features/admin/reason-dialog";
import { itinerariesApi } from "../api/itineraries-api";
import { itineraryMutationMessage } from "../messages";
import { itineraryEditorPath } from "../paths";
import { itineraryKeys } from "../query-keys";

/** Writes the server's returned option into the cache and refreshes the enquiry's option lists. */
function storeItinerary(queryClient: ReturnType<typeof useQueryClient>, updated: ItineraryDetail) {
  queryClient.setQueryData(itineraryKeys.detail(updated.id), updated);
  void queryClient.invalidateQueries({ queryKey: itineraryKeys.lists });
}

/**
 * Duplicate, archive and restore. Each button shows only when the server lists the action in allowedActions.
 * Archive and restore need a reason and the current version.
 */
export function LifecycleControls({ itinerary }: { itinerary: ItineraryDetail }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<"archive" | "restore" | undefined>();
  const can = (action: ItineraryDetail["allowedActions"][number]) =>
    itinerary.allowedActions.includes(action);

  const duplicate = useMutation({
    mutationFn: () => itinerariesApi.duplicate(itinerary.id),
    onSuccess: (copy) => {
      storeItinerary(queryClient, copy);
      navigate(itineraryEditorPath(copy.id));
    },
  });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {can("duplicate") ? (
          <Button
            type="button"
            variant="outline"
            disabled={duplicate.isPending}
            onClick={() => duplicate.mutate()}
          >
            {duplicate.isPending ? "Duplicating..." : "Duplicate as new option"}
          </Button>
        ) : null}
        {can("archive") ? (
          <Button type="button" variant="outline" onClick={() => setDialog("archive")}>
            Archive option
          </Button>
        ) : null}
        {can("restore") ? (
          <Button type="button" variant="outline" onClick={() => setDialog("restore")}>
            Restore option
          </Button>
        ) : null}
      </div>
      {duplicate.isError ? (
        <p role="alert" className="text-sm text-danger">
          {itineraryMutationMessage(duplicate.error)}
        </p>
      ) : null}

      {dialog === "archive" ? (
        <ReasonDialog
          open
          onClose={() => setDialog(undefined)}
          title="Archive this option?"
          description="An archived option stays in the enquiry, marked archived, and cannot be edited until it is restored."
          confirmLabel="Archive option"
          destructive
          reasonSchema={archiveItineraryRequestSchema.shape.reason}
          errorMessage={itineraryMutationMessage}
          onConfirm={async (reason) => {
            const updated = await itinerariesApi.archive(itinerary.id, itinerary.version, reason);
            storeItinerary(queryClient, updated);
            setDialog(undefined);
          }}
        />
      ) : null}
      {dialog === "restore" ? (
        <ReasonDialog
          open
          onClose={() => setDialog(undefined)}
          title="Restore this option?"
          description="The option becomes editable again."
          confirmLabel="Restore option"
          reasonSchema={restoreItineraryRequestSchema.shape.reason}
          errorMessage={itineraryMutationMessage}
          onConfirm={async (reason) => {
            const updated = await itinerariesApi.restore(itinerary.id, itinerary.version, reason);
            storeItinerary(queryClient, updated);
            setDialog(undefined);
          }}
        />
      ) : null}
    </div>
  );
}
