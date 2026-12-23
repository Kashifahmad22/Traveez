import type { BookingService } from "@ghar/contracts";
import { formatDateTime } from "@/lib/format-date";
import { SERVICE_STATUS_LABELS } from "./labels";

type HistoryEntry = BookingService["history"][number];

/** One history row in plain words: the move, the reference, the reason, who and when. */
function entryText(entry: HistoryEntry): string {
  if (entry.fromStatus === null) return `Created as ${SERVICE_STATUS_LABELS[entry.toStatus]}`;
  return `${SERVICE_STATUS_LABELS[entry.fromStatus]} to ${SERVICE_STATUS_LABELS[entry.toStatus]}`;
}

/** Service history, oldest first. Append-only on the server; notes are never listed here. */
export function ServiceHistory({
  id,
  history,
}: {
  id: string;
  history: BookingService["history"];
}) {
  if (history.length === 0) {
    return (
      <p id={id} className="text-sm text-muted-foreground">
        No history yet.
      </p>
    );
  }
  return (
    <ol id={id} aria-label="Service history" className="space-y-2">
      {history.map((entry) => (
        <li key={entry.id} className="rounded-md border border-border bg-surface p-2 text-sm">
          <p className="font-medium text-foreground">{entryText(entry)}</p>
          {entry.confirmationRef ? <p>Reference: {entry.confirmationRef}</p> : null}
          {entry.reason ? <p className="whitespace-pre-line">Reason: {entry.reason}</p> : null}
          <p className="text-xs text-muted-foreground">
            {entry.actor.name} · {formatDateTime(entry.at)}
          </p>
        </li>
      ))}
    </ol>
  );
}
