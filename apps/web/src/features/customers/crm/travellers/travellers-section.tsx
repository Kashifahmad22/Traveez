import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { hasPermission, permissionKey, type Traveller } from "@ghar/contracts";
import { useState } from "react";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { formatCalendarDate } from "@/lib/format-date";
import { crmApi } from "../../api/crm-api";
import { CrmSection } from "../crm-section";
import { GENDER_LABELS, RELATION_LABELS } from "../crm-labels";
import { crmSaveMessage } from "../crm-messages";
import { crmKeys } from "../crm-query-keys";
import { TravellerForm } from "./traveller-form";

/** Travellers of one customer (CRM-3). Buttons follow the server's allowedActions; the add button needs customers.edit. */
export function TravellersSection({ customerId }: { customerId: string }) {
  const user = useAuthenticatedUser();
  const canEdit = hasPermission(user, permissionKey("customers", "edit"));
  const queryClient = useQueryClient();
  const [includeArchived, setIncludeArchived] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>();
  const [rowError, setRowError] = useState<string | undefined>();

  const list = useQuery({
    queryKey: crmKeys.travellers(customerId, includeArchived),
    queryFn: ({ signal }) => crmApi.listTravellers(customerId, includeArchived, signal),
  });

  const lifecycle = useMutation({
    mutationFn: ({ traveller, action }: { traveller: Traveller; action: "archive" | "restore" }) =>
      action === "archive"
        ? crmApi.archiveTraveller(traveller.id, traveller.version)
        : crmApi.restoreTraveller(traveller.id, traveller.version),
    onSuccess: () => {
      setRowError(undefined);
      void queryClient.invalidateQueries({ queryKey: crmKeys.travellersPrefix(customerId) });
      void queryClient.invalidateQueries({ queryKey: crmKeys.timelinePrefix(customerId) });
    },
    onError: (error) => setRowError(crmSaveMessage(error)),
  });

  const items = list.data?.items ?? [];
  let body;
  if (list.isPending) {
    body = <LoadingState label="Loading travellers" />;
  } else if (list.isError) {
    body = <ApiErrorView error={list.error} onRetry={() => void list.refetch()} />;
  } else if (items.length === 0) {
    body = (
      <p className="text-sm text-muted-foreground">
        {includeArchived ? "No travellers recorded yet." : "No active travellers recorded yet."}
      </p>
    );
  } else {
    body = (
      <ul className="space-y-3">
        {items.map((traveller) => (
          <li key={traveller.id} className="rounded-md border border-border bg-surface p-3">
            {editingId === traveller.id ? (
              <TravellerForm
                customerId={customerId}
                traveller={traveller}
                onDone={() => setEditingId(undefined)}
                onCancel={() => setEditingId(undefined)}
              />
            ) : (
              <TravellerRow
                traveller={traveller}
                busy={lifecycle.isPending}
                onEdit={() => {
                  setRowError(undefined);
                  setEditingId(traveller.id);
                }}
                onLifecycle={(action) => {
                  setRowError(undefined);
                  lifecycle.mutate({ traveller, action });
                }}
              />
            )}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <CrmSection
      id="customer-travellers"
      title="Travellers"
      action={
        canEdit && !adding ? (
          <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
            Add traveller
          </Button>
        ) : null
      }
    >
      <label className="flex items-center gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          className="h-4 w-4"
          checked={includeArchived}
          onChange={(event) => setIncludeArchived(event.target.checked)}
        />
        Show archived
      </label>
      {adding ? (
        <TravellerForm
          customerId={customerId}
          onDone={() => setAdding(false)}
          onCancel={() => setAdding(false)}
        />
      ) : null}
      {rowError ? (
        <p role="alert" className="text-sm text-danger">
          {rowError}
        </p>
      ) : null}
      {body}
    </CrmSection>
  );
}

function TravellerRow({
  traveller,
  busy,
  onEdit,
  onLifecycle,
}: {
  traveller: Traveller;
  busy: boolean;
  onEdit: () => void;
  onLifecycle: (action: "archive" | "restore") => void;
}) {
  const details = [
    traveller.dob ? `Born ${formatCalendarDate(traveller.dob)}` : null,
    traveller.gender ? GENDER_LABELS[traveller.gender] : null,
    traveller.nationality ? `Nationality ${traveller.nationality}` : null,
  ].filter((part): part is string => part !== null);

  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium text-foreground">{traveller.name}</p>
          <Badge tone="info">{RELATION_LABELS[traveller.relation]}</Badge>
          {traveller.archived ? <Badge tone="warning">Archived</Badge> : null}
        </div>
        {details.length > 0 ? (
          <p className="text-sm text-muted-foreground">{details.join(" · ")}</p>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        {traveller.allowedActions.includes("edit") ? (
          <Button
            variant="outline"
            size="sm"
            aria-label={`Edit ${traveller.name}`}
            disabled={busy}
            onClick={onEdit}
          >
            Edit
          </Button>
        ) : null}
        {traveller.allowedActions.includes("archive") ? (
          <Button
            variant="outline"
            size="sm"
            aria-label={`Archive ${traveller.name}`}
            disabled={busy}
            onClick={() => onLifecycle("archive")}
          >
            Archive
          </Button>
        ) : null}
        {traveller.allowedActions.includes("restore") ? (
          <Button
            variant="outline"
            size="sm"
            aria-label={`Restore ${traveller.name}`}
            disabled={busy}
            onClick={() => onLifecycle("restore")}
          >
            Restore
          </Button>
        ) : null}
      </div>
    </div>
  );
}
