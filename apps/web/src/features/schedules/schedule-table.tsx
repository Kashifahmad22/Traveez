import type { CurrentSchedule } from "@ghar/contracts";
import { Badge } from "@/components/ui/badge";
import { formatCalendarDate } from "@/lib/format-date";
import { formatPaiseInr } from "@/features/quotations/money";
import {
  CANCELLED_INSTALMENT_LABEL,
  INSTALMENT_STATE_LABELS,
  INSTALMENT_STATE_TONES,
} from "./labels";

/**
 * The current revision's instalments with the coverage the server derived. Every figure is shown as sent; the
 * table adds no total (the booking total is shown above it, from the server).
 */
export function ScheduleTable({
  current,
  cancelled = false,
}: {
  current: CurrentSchedule;
  /** A CANCELLED booking: the status cell reads "Not due (cancelled)" instead of the instalment state. */
  cancelled?: boolean;
}) {
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full min-w-[40rem] text-left text-sm">
        <caption className="px-3 py-2 text-left text-xs text-muted-foreground">
          Instalments of revision {current.revision}, in due date order.
        </caption>
        <thead className="bg-muted text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              No.
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Instalment
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Due date
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Amount
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Covered
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Remaining
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Status
            </th>
          </tr>
        </thead>
        <tbody>
          {current.instalments.map((instalment) => (
            <tr key={instalment.seq} className="border-t border-border align-top">
              <td className="px-3 py-2 tabular-nums">{instalment.seq}</td>
              <td className="px-3 py-2 text-foreground">{instalment.label}</td>
              <td className="px-3 py-2 whitespace-nowrap">
                <time dateTime={instalment.dueDate}>{formatCalendarDate(instalment.dueDate)}</time>
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {formatPaiseInr(instalment.amountPaise)}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {formatPaiseInr(instalment.coveredPaise)}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {formatPaiseInr(instalment.remainingPaise)}
              </td>
              <td className="px-3 py-2">
                <div className="flex flex-wrap gap-1">
                  {cancelled ? (
                    <Badge tone="neutral">{CANCELLED_INSTALMENT_LABEL}</Badge>
                  ) : (
                    <Badge tone={INSTALMENT_STATE_TONES[instalment.state]}>
                      {INSTALMENT_STATE_LABELS[instalment.state]}
                    </Badge>
                  )}
                  {instalment.isOverdue ? <Badge tone="danger">Overdue</Badge> : null}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
