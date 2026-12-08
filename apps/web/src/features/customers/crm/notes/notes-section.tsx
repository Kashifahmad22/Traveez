import { hasPermission, permissionKey, type Note } from "@ghar/contracts";
import { useState } from "react";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { formatDateTime } from "@/lib/format-date";
import { crmApi } from "../../api/crm-api";
import { CrmSection } from "../crm-section";
import { crmKeys } from "../crm-query-keys";
import { useCursorList } from "../use-cursor-list";
import { NoteForm } from "./note-form";

/**
 * Notes on one customer (CRM-3). The server filters PRIVATE notes the caller may not see; the list is
 * rendered as received. Only the author gets an edit control (allowedActions); there is no delete.
 */
export function NotesSection({ customerId }: { customerId: string }) {
  const user = useAuthenticatedUser();
  const canCreate = hasPermission(user, permissionKey("crm", "create"));
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>();
  const { query, items } = useCursorList(crmKeys.notes(customerId), (cursor, signal) =>
    crmApi.listNotes(customerId, cursor, signal),
  );

  let body;
  if (query.isPending) {
    body = <LoadingState label="Loading notes" />;
  } else if (query.isError && items.length === 0) {
    body = <ApiErrorView error={query.error} onRetry={() => void query.refetch()} />;
  } else if (items.length === 0) {
    body = <p className="text-sm text-muted-foreground">No notes yet.</p>;
  } else {
    body = (
      <>
        <ul className="space-y-3">
          {items.map((note) => (
            <li key={note.id} className="rounded-md border border-border bg-surface p-3">
              {editingId === note.id ? (
                <NoteForm
                  customerId={customerId}
                  note={note}
                  onDone={() => setEditingId(undefined)}
                  onCancel={() => setEditingId(undefined)}
                />
              ) : (
                <NoteItem note={note} onEdit={() => setEditingId(note.id)} />
              )}
            </li>
          ))}
        </ul>
        {query.isFetchNextPageError ? (
          <p role="alert" className="text-sm text-danger">
            Could not load more notes.
          </p>
        ) : null}
        {query.hasNextPage ? (
          <Button
            variant="outline"
            size="sm"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? "Loading..." : "Show more notes"}
          </Button>
        ) : null}
      </>
    );
  }

  return (
    <CrmSection
      id="customer-notes"
      title="Notes"
      action={
        canCreate && !adding ? (
          <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
            Add note
          </Button>
        ) : null
      }
    >
      {adding ? (
        <NoteForm
          customerId={customerId}
          onDone={() => setAdding(false)}
          onCancel={() => setAdding(false)}
        />
      ) : null}
      {body}
    </CrmSection>
  );
}

function NoteItem({ note, onEdit }: { note: Note; onEdit: () => void }) {
  const isPrivate = note.visibility === "PRIVATE";
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {isPrivate ? <Badge tone="warning">Private</Badge> : <Badge tone="neutral">Team</Badge>}
        <p className="text-xs text-muted-foreground">
          {note.author.name} ·{" "}
          <time dateTime={note.createdAt}>{formatDateTime(note.createdAt)}</time>
          {note.version > 1 ? " · Edited" : null}
        </p>
      </div>
      <p className="whitespace-pre-line text-sm text-foreground">{note.body}</p>
      {note.allowedActions.includes("edit") ? (
        <Button variant="outline" size="sm" aria-label="Edit note" onClick={onEdit}>
          Edit
        </Button>
      ) : null}
    </div>
  );
}
