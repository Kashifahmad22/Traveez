import type { BookingDetail } from "@ghar/contracts";
import { BOOKING_STATUS_LABELS, HISTORY_KIND_LABELS, OPERATIONAL_FIELD_LABELS } from "../labels";
import { formatDateTime } from "@/lib/format-date";

type HistoryEntry = BookingDetail["history"][number];

/** One history row in plain words. Field names only: the values of operational fields are never listed. */
function entryText(entry: HistoryEntry): string {
  if (entry.kind === "STATUS_CHANGED" && entry.fromStatus && entry.toStatus) {
    return `${BOOKING_STATUS_LABELS[entry.fromStatus]} to ${BOOKING_STATUS_LABELS[entry.toStatus]}`;
  }
  if (entry.kind === "CREATED" && entry.toStatus) {
    return `Created as ${BOOKING_STATUS_LABELS[entry.toStatus]}`;
  }
  return "";
}

/** Booking history, oldest first. Append-only on the server. */
export function HistoryList({ history }: { history: BookingDetail["history"] }) {
  return (
    <section aria-labelledby="history-heading" className="space-y-3">
      <h2 id="history-heading" className="text-lg font-semibold text-foreground">
        History
      </h2>
      {history.length === 0 ? (
        <p className="text-sm text-muted-foreground">No history yet.</p>
      ) : (
        <ol className="space-y-3">
          {history.map((entry) => {
            const changed = entry.changedFields.map(
              (field) => OPERATIONAL_FIELD_LABELS[field] ?? field,
            );
            const summary = entryText(entry);
            return (
              <li key={entry.id} className="rounded-md border border-border bg-surface p-3 text-sm">
                <p className="font-medium text-foreground">
                  {HISTORY_KIND_LABELS[entry.kind] ?? entry.kind}
                  {summary ? <span className="font-normal"> · {summary}</span> : null}
                </p>
                {entry.reason ? (
                  <p className="whitespace-pre-line text-foreground">Reason: {entry.reason}</p>
                ) : null}
                {changed.length > 0 ? (
                  <p className="text-muted-foreground">Changed: {changed.join(", ")}</p>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  {entry.actor.name} · {formatDateTime(entry.at)}
                </p>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
