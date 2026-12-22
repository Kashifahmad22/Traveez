import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DESTINATION_TYPES,
  hasPermission,
  permissionKey,
  archiveDestinationRequestSchema,
  restoreDestinationRequestSchema,
  type Destination,
  type DestinationType,
} from "@ghar/contracts";
import { useId, useState } from "react";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { ReasonDialog } from "@/features/admin/reason-dialog";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { ListPagination } from "@/features/catalog/shared/list-pagination";
import { useDebouncedValue } from "@/features/catalog/shared/list-params";
import {
  destinationsApi,
  type DestinationListParams,
} from "@/features/destinations/api/destinations-api";
import { DESTINATION_TYPE_LABELS } from "@/features/destinations/labels";
import { destinationMutationMessage } from "@/features/destinations/messages";
import { destinationKeys } from "@/features/destinations/query-keys";
import { DestinationFormDialog } from "./destination-form-dialog";
import { DestinationList } from "./destination-list";

export const DESTINATIONS_PATH = "/settings/destinations";
export const DESTINATION_PAGE_SIZE = 25;
const SEARCH_DEBOUNCE_MS = 300;

type DialogState =
  | { kind: "create" }
  | { kind: "edit"; destination: Destination }
  | { kind: "archive"; destination: Destination }
  | { kind: "restore"; destination: Destination };

/**
 * Settings > Destinations (SUP-4, D-087). The managed list enquiries and itineraries pick from. Reads need
 * settings.view; add, edit, archive and restore need settings.edit (cosmetic here: the API decides every write).
 */
export function DestinationsPage() {
  const user = useAuthenticatedUser();
  const queryClient = useQueryClient();
  const canEdit = hasPermission(user, permissionKey("settings", "edit"));
  const ids = { search: useId(), type: useId(), archived: useId() };
  const [searchText, setSearchText] = useState("");
  const q = useDebouncedValue(searchText.trim(), SEARCH_DEBOUNCE_MS);
  const [type, setType] = useState<DestinationType | "">("");
  const [includeArchived, setIncludeArchived] = useState(false);
  // The page resets to 1 whenever a filter changes: the page is kept with the filters it belongs to.
  const filterKey = JSON.stringify([q, type, includeArchived]);
  const [pageState, setPageState] = useState({ key: filterKey, page: 1 });
  const page = pageState.key === filterKey ? pageState.page : 1;
  const setPage = (next: number) => setPageState({ key: filterKey, page: next });
  const [notice, setNotice] = useState<string | undefined>();
  const [dialog, setDialog] = useState<DialogState | undefined>();

  const params: DestinationListParams = {
    page,
    pageSize: DESTINATION_PAGE_SIZE,
    q: q === "" ? undefined : q,
    type: type === "" ? undefined : type,
    includeArchived,
  };

  const list = useQuery({
    queryKey: destinationKeys.list(params),
    queryFn: ({ signal }) => destinationsApi.list(params, signal),
    placeholderData: keepPreviousData,
  });

  const hasFilters = q !== "" || type !== "" || includeArchived;

  function afterChange(message: string) {
    void queryClient.invalidateQueries({ queryKey: destinationKeys.all });
    setDialog(undefined);
    setNotice(message);
  }

  return (
    <section className="max-w-4xl space-y-6" aria-labelledby="destinations-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 id="destinations-heading" className="text-2xl font-semibold text-foreground">
          Destinations
        </h1>
        {canEdit ? (
          <Button onClick={() => setDialog({ kind: "create" })}>Add destination</Button>
        ) : null}
      </div>
      <p className="text-sm text-muted-foreground">
        The places the agency sells. Enquiries and itineraries suggest from this list. Places not on
        it yet can still be typed in.
      </p>

      {notice ? (
        <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          {notice}
        </p>
      ) : null}

      <form
        role="search"
        aria-label="Filter destinations"
        onSubmit={(event) => event.preventDefault()}
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="space-y-2 lg:col-span-2">
          <Label htmlFor={ids.search}>Search destinations</Label>
          <Input
            id={ids.search}
            type="search"
            placeholder="Name or other name"
            autoComplete="off"
            maxLength={80}
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={ids.type}>Type</Label>
          <Select
            id={ids.type}
            value={type}
            onChange={(event) => setType(event.target.value as DestinationType | "")}
          >
            <option value="">All types</option>
            {DESTINATION_TYPES.map((value) => (
              <option key={value} value={value}>
                {DESTINATION_TYPE_LABELS[value]}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex items-end">
          <label htmlFor={ids.archived} className="flex items-center gap-2 text-sm text-foreground">
            <input
              id={ids.archived}
              type="checkbox"
              checked={includeArchived}
              onChange={(event) => setIncludeArchived(event.target.checked)}
            />
            Show archived
          </label>
        </div>
      </form>

      <div
        aria-busy={list.isPlaceholderData ? true : undefined}
        className={list.isPlaceholderData ? "space-y-4 opacity-60" : "space-y-4"}
      >
        {list.isPending ? <LoadingState label="Loading destinations" /> : null}
        {list.isError ? (
          <ApiErrorView error={list.error} onRetry={() => void list.refetch()} />
        ) : null}
        {list.data && list.data.items.length === 0 ? (
          <div className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            {hasFilters
              ? "No destinations match these filters."
              : canEdit
                ? "No destinations yet. Add the countries, states, cities and areas you sell."
                : "No destinations yet."}
          </div>
        ) : null}
        {list.data && list.data.items.length > 0 ? (
          <>
            <DestinationList
              items={list.data.items}
              canEdit={canEdit}
              onEdit={(destination) => setDialog({ kind: "edit", destination })}
              onArchive={(destination) => setDialog({ kind: "archive", destination })}
              onRestore={(destination) => setDialog({ kind: "restore", destination })}
            />
            <ListPagination
              page={list.data.page}
              total={list.data.total}
              pageSize={list.data.pageSize}
              shown={list.data.items.length}
              onPage={setPage}
            />
          </>
        ) : null}
      </div>

      {dialog?.kind === "create" ? (
        <DestinationFormDialog
          mode="create"
          onClose={() => setDialog(undefined)}
          onSaved={afterChange}
        />
      ) : null}
      {dialog?.kind === "edit" ? (
        <DestinationFormDialog
          mode="edit"
          destination={dialog.destination}
          onClose={() => setDialog(undefined)}
          onSaved={afterChange}
        />
      ) : null}
      {dialog?.kind === "archive" || dialog?.kind === "restore"
        ? renderLifecycleDialog(dialog)
        : null}
    </section>
  );

  function renderLifecycleDialog(state: Extract<DialogState, { kind: "archive" | "restore" }>) {
    const { destination } = state;
    const archiving = state.kind === "archive";
    return (
      <ReasonDialog
        open
        onClose={() => setDialog(undefined)}
        title={archiving ? `Archive ${destination.name}` : `Restore ${destination.name}`}
        description={
          archiving
            ? "An archived place is hidden from the list and from the enquiry and itinerary suggestions. Places already saved on enquiries and itineraries keep their names."
            : "The place returns to the list and to the suggestions. Its parent must be active."
        }
        confirmLabel={archiving ? "Archive destination" : "Restore destination"}
        reasonSchema={
          archiving
            ? archiveDestinationRequestSchema.shape.reason
            : restoreDestinationRequestSchema.shape.reason
        }
        destructive={archiving}
        errorMessage={destinationMutationMessage}
        onConfirm={async (reason) => {
          try {
            if (archiving) {
              await destinationsApi.archive(destination.id, destination.version, reason);
              afterChange("Destination archived.");
            } else {
              await destinationsApi.restore(destination.id, destination.version, reason);
              afterChange("Destination restored.");
            }
          } catch (error) {
            // A business-rule or stale-record refusal: reload the list so the row matches the server again.
            void queryClient.invalidateQueries({ queryKey: destinationKeys.all });
            throw error;
          }
        }}
      />
    );
  }
}
