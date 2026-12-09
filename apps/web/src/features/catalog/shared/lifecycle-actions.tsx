import { useMutation } from "@tanstack/react-query";
import { archiveCatalogRequestSchema } from "@ghar/contracts";
import { useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { ReasonDialog } from "@/features/admin/reason-dialog";
import { catalogBusinessCode, catalogMutationMessage } from "../messages";

type Dialog = "archive" | "restore";

export interface LifecycleRecord {
  id: string;
  allowedActions: readonly string[];
}

export interface LifecycleActionsProps<T extends LifecycleRecord> {
  /** Copy for the dialogs, e.g. "hotel property" or "vehicle". */
  noun: string;
  record: T;
  /** Shown as the Edit link when the server allows editing. */
  editHref: string;
  archive: (id: string, reason: string) => Promise<T>;
  restore: (id: string, reason: string) => Promise<T>;
  /** Called with the server's record after a successful change. The parent stores it and refreshes lists. */
  onChanged: (updated: T, message: string) => void;
  /** Called after a business-rule failure, so the parent can reload the record and its buttons. */
  onRuleError: () => void;
}

/**
 * Edit, Archive and Restore. Buttons come only from the server's allowedActions. A business-rule failure
 * asks the parent to reload the record, so the buttons match the server again.
 */
export function LifecycleActions<T extends LifecycleRecord>({
  noun,
  record,
  editHref,
  archive,
  restore,
  onChanged,
  onRuleError,
}: LifecycleActionsProps<T>) {
  const [dialog, setDialog] = useState<Dialog | undefined>();
  const allowed = record.allowedActions;
  const showEdit = allowed.includes("edit");
  const showArchive = allowed.includes("archive");
  const showRestore = allowed.includes("restore");

  const lifecycle = useMutation({
    mutationFn: ({ action, reason }: { action: Dialog; reason: string }) =>
      action === "archive" ? archive(record.id, reason) : restore(record.id, reason),
    onSuccess: (updated, variables) => {
      setDialog(undefined);
      onChanged(
        updated,
        variables.action === "archive"
          ? `${capitalise(noun)} archived.`
          : `${capitalise(noun)} restored.`,
      );
    },
    onError: (error) => {
      if (catalogBusinessCode(error)) onRuleError();
    },
  });

  if (!showEdit && !showArchive && !showRestore) return null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {showEdit ? (
          <Button asChild variant="outline">
            <Link to={editHref}>Edit</Link>
          </Button>
        ) : null}
        {showArchive ? (
          <Button variant="outline" onClick={() => setDialog("archive")}>
            Archive
          </Button>
        ) : null}
        {showRestore ? (
          <Button variant="outline" onClick={() => setDialog("restore")}>
            Restore
          </Button>
        ) : null}
      </div>

      {dialog ? (
        <ReasonDialog
          open
          onClose={() => setDialog(undefined)}
          title={dialog === "archive" ? `Archive ${noun}` : `Restore ${noun}`}
          description={
            dialog === "archive"
              ? `Archived ${noun}s are hidden from the list unless you include them. An archived ${noun} is also left out of the itinerary picker.`
              : `The ${noun} returns to the active list and to the itinerary picker.`
          }
          confirmLabel={dialog === "archive" ? `Archive ${noun}` : `Restore ${noun}`}
          reasonSchema={archiveCatalogRequestSchema.shape.reason}
          destructive={dialog === "archive"}
          errorMessage={catalogMutationMessage}
          onConfirm={async (reason) => {
            await lifecycle.mutateAsync({ action: dialog, reason });
          }}
        />
      ) : null}
    </div>
  );
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
