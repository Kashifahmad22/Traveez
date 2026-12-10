import type { ScheduleRevision } from "@ghar/contracts";
import { formatCalendarDate, formatDateTime } from "@/lib/format-date";
import { formatPaiseInr } from "@/features/quotations/money";

/**
 * Every revision, newest first, collapsed by default. Revisions are append-only on the server, so this list is a
 * record, not an editor: nothing here changes a revision.
 */
export function ScheduleHistory({
  history,
  currentRevision,
}: {
  history: readonly ScheduleRevision[];
  currentRevision: number | undefined;
}) {
  if (history.length === 0) return null;
  return (
    <details className="group rounded-md border border-border bg-surface">
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-foreground focus-visible:outline-2 focus-visible:outline-ring">
        Revision history ({history.length})
      </summary>
      <ol className="space-y-4 border-t border-border p-3">
        {history.map((revision) => (
          <li key={revision.revision} className="space-y-2 text-sm">
            <p className="font-medium text-foreground">
              Revision {revision.revision}
              {revision.revision === currentRevision ? " (current)" : ""}
            </p>
            <p className="text-muted-foreground">
              {revision.reason ?? "Initial schedule"} · {revision.createdBy.name} ·{" "}
              <time dateTime={revision.createdAt}>{formatDateTime(revision.createdAt)}</time>
            </p>
            <ul className="space-y-1 pl-4">
              {revision.instalments.map((instalment) => (
                <li key={instalment.seq} className="flex flex-wrap gap-x-3 tabular-nums">
                  <span className="text-foreground">
                    {instalment.seq}. {instalment.label}
                  </span>
                  <span className="text-muted-foreground">
                    due {formatCalendarDate(instalment.dueDate)}
                  </span>
                  <span className="text-muted-foreground">
                    {formatPaiseInr(instalment.amountPaise)}
                  </span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </details>
  );
}
