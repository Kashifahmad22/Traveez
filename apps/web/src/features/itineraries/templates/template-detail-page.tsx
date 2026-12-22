import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  archiveItineraryTemplateRequestSchema,
  idSchema,
  restoreItineraryTemplateRequestSchema,
  type ItineraryTemplateDetail,
} from "@ghar/contracts";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { NotFoundState } from "@/components/states/not-found-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ReasonDialog } from "@/features/admin/reason-dialog";
import { ApiError } from "@/lib/api/errors";
import { itineraryTemplatesApi, type ReplaceTemplateDaysInput } from "../api/templates-api";
import { ConflictNotice } from "../editor/conflict-notice";
import { DayPlanEditor } from "../editor/day-plan-editor";
import { TEMPLATES_PATH } from "../paths";
import { templateKeys } from "../query-keys";
import { templateMutationMessage } from "./messages";
import { TemplateDetailsDialog } from "./template-details-dialog";
import { TemplateSummary } from "./template-summary";

/**
 * One template at /trips/itinerary-templates/:id. A missing or malformed id shows the not-found state. Every action
 * comes from the server's allowedActions. The detail is not refetched on focus, so a background refresh never
 * replaces what the user is typing.
 */
export function ItineraryTemplateDetailPage() {
  const { templateId = "" } = useParams();
  const queryClient = useQueryClient();
  const [generation, setGeneration] = useState(0);
  const validId = idSchema.safeParse(templateId).success;
  const detail = useQuery({
    queryKey: templateKeys.detail(templateId),
    queryFn: ({ signal }) => itineraryTemplatesApi.get(templateId, signal),
    enabled: validId,
    refetchOnWindowFocus: false,
  });

  if (!validId) return <NotFoundState />;
  if (detail.isPending) return <LoadingState label="Loading template" />;
  if (detail.isError) {
    return <ApiErrorView error={detail.error} onRetry={() => void detail.refetch()} />;
  }

  /** "Reload latest": fetch the saved version, then remount so drafts start from it. */
  async function reloadLatest() {
    await queryClient.invalidateQueries({ queryKey: templateKeys.detail(templateId) });
    setGeneration((g) => g + 1);
  }

  return (
    <TemplateDetail
      key={`${detail.data.id}:${generation}`}
      template={detail.data}
      onReload={reloadLatest}
    />
  );
}

type Dialog = "details" | "archive" | "restore";

function TemplateDetail({
  template,
  onReload,
}: {
  template: ItineraryTemplateDetail;
  onReload: () => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<Dialog | undefined>();
  const [editingDays, setEditingDays] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();
  const [conflict, setConflict] = useState(false);
  const can = (action: ItineraryTemplateDetail["allowedActions"][number]) =>
    template.allowedActions.includes(action);
  const canEditDays = can("edit");
  const showDays = editingDays && canEditDays;

  /** Writes the server's returned template into the cache and refreshes the template lists. */
  function store(updated: ItineraryTemplateDetail) {
    queryClient.setQueryData(templateKeys.detail(updated.id), updated);
    void queryClient.invalidateQueries({ queryKey: templateKeys.lists });
    setConflict(false);
  }

  /** Sends the whole day plan with the loaded version. Only the edit mode ever calls it. */
  async function saveDays(body: ReplaceTemplateDaysInput) {
    const updated = await itineraryTemplatesApi.replaceDays(template.id, body);
    store(updated);
    return updated;
  }

  function saved(message: string, updated: ItineraryTemplateDetail) {
    store(updated);
    setDialog(undefined);
    setNotice(message);
  }

  /** A 409 closes the dialog and shows the reload prompt on the page. Other failures stay in the dialog. */
  function conflicted() {
    setDialog(undefined);
    setConflict(true);
    setNotice(undefined);
  }

  return (
    <section className="max-w-5xl space-y-6" aria-labelledby="template-heading">
      <Link to={TEMPLATES_PATH} className="text-sm text-accent hover:underline">
        ← Back to templates
      </Link>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 id="template-heading" className="text-2xl font-semibold text-foreground">
            {template.name}
          </h1>
          {template.archived ? <Badge tone="neutral">Archived</Badge> : null}
        </div>
        <p className="text-sm text-muted-foreground">
          {template.dayCount} {template.dayCount === 1 ? "day" : "days"} · {template.nights}{" "}
          {template.nights === 1 ? "night" : "nights"} · Created by {template.createdBy.name}
        </p>
      </header>

      <TemplateActions
        canDetails={can("edit")}
        canEditDays={canEditDays}
        editingDays={showDays}
        canArchive={can("archive")}
        canRestore={can("restore")}
        onDetails={() => setDialog("details")}
        onEditDays={() => {
          setNotice(undefined);
          setEditingDays(true);
        }}
        onDoneDays={() => setEditingDays(false)}
        onArchive={() => setDialog("archive")}
        onRestore={() => setDialog("restore")}
      />

      {template.archived ? (
        <p className="text-sm text-muted-foreground">
          This template is archived. Restore it to make changes.
        </p>
      ) : null}
      {!template.archived && !can("edit") ? (
        <p className="text-sm text-muted-foreground">
          You can view this template but not change it.
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}
      {conflict ? <ConflictNotice subject="template" onReload={() => void onReload()} /> : null}

      <TemplateSummary template={template} />

      {showDays ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            Unsaved day changes are discarded when you press Done editing days.
          </p>
          <DayPlanEditor
            key="edit"
            days={template.days}
            version={template.version}
            readOnly={false}
            onDirtyChange={noop}
            onReload={() => void onReload()}
            save={saveDays}
            errorMessage={templateMutationMessage}
            saveLabel="Save days"
            savedMessage="Days saved."
            subject="template"
          />
        </div>
      ) : (
        <DayPlanEditor
          key="view"
          days={template.days}
          version={template.version}
          readOnly
          onDirtyChange={noop}
          onReload={() => void onReload()}
          save={saveDays}
          errorMessage={templateMutationMessage}
        />
      )}

      {dialog === "details" ? (
        <TemplateDetailsDialog
          template={template}
          onClose={() => setDialog(undefined)}
          onSaved={(updated) => saved("Template updated.", updated)}
          onConflict={conflicted}
        />
      ) : null}
      {dialog === "archive" ? (
        <ReasonDialog
          open
          onClose={() => setDialog(undefined)}
          title="Archive this template?"
          description="An archived template is hidden from the list by default and cannot be used to start new options until it is restored."
          confirmLabel="Archive template"
          destructive
          reasonSchema={archiveItineraryTemplateRequestSchema.shape.reason}
          errorMessage={templateMutationMessage}
          onConfirm={async (reason) => {
            try {
              saved(
                "Template archived.",
                await itineraryTemplatesApi.archive(template.id, template.version, reason),
              );
            } catch (error) {
              if (error instanceof ApiError && error.status === 409) {
                conflicted();
                return;
              }
              throw error;
            }
          }}
        />
      ) : null}
      {dialog === "restore" ? (
        <ReasonDialog
          open
          onClose={() => setDialog(undefined)}
          title="Restore this template?"
          description="The template becomes editable again and can start new options."
          confirmLabel="Restore template"
          reasonSchema={restoreItineraryTemplateRequestSchema.shape.reason}
          errorMessage={templateMutationMessage}
          onConfirm={async (reason) => {
            try {
              saved(
                "Template restored.",
                await itineraryTemplatesApi.restore(template.id, template.version, reason),
              );
            } catch (error) {
              if (error instanceof ApiError && error.status === 409) {
                conflicted();
                return;
              }
              throw error;
            }
          }}
        />
      ) : null}
    </section>
  );
}

function noop() {
  /* The template day editor has no unsaved-changes notice of its own. */
}

function TemplateActions({
  canDetails,
  canEditDays,
  editingDays,
  canArchive,
  canRestore,
  onDetails,
  onEditDays,
  onDoneDays,
  onArchive,
  onRestore,
}: {
  canDetails: boolean;
  canEditDays: boolean;
  editingDays: boolean;
  canArchive: boolean;
  canRestore: boolean;
  onDetails: () => void;
  onEditDays: () => void;
  onDoneDays: () => void;
  onArchive: () => void;
  onRestore: () => void;
}) {
  if (!canDetails && !canEditDays && !canArchive && !canRestore) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {canDetails ? (
        <Button type="button" variant="outline" onClick={onDetails}>
          Edit details
        </Button>
      ) : null}
      {canEditDays && !editingDays ? (
        <Button type="button" variant="outline" onClick={onEditDays}>
          Edit days
        </Button>
      ) : null}
      {editingDays ? (
        <Button type="button" variant="outline" onClick={onDoneDays}>
          Done editing days
        </Button>
      ) : null}
      {canArchive ? (
        <Button type="button" variant="outline" onClick={onArchive}>
          Archive template
        </Button>
      ) : null}
      {canRestore ? (
        <Button type="button" variant="outline" onClick={onRestore}>
          Restore template
        </Button>
      ) : null}
    </div>
  );
}
