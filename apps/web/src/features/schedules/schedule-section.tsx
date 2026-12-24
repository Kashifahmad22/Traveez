import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { BookingSchedule } from "@ghar/contracts";
import { useEffect, useState } from "react";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { ME_QUERY_KEY } from "@/features/auth/me-query";
import { formatPaiseInr } from "@/features/quotations/money";
import { formatCalendarDate } from "@/lib/format-date";
import { isApiError } from "@/lib/api/errors";
import { schedulesApi } from "./api/schedules-api";
import { EditScheduleDialog } from "./edit/edit-schedule-dialog";
import { ScheduleHistory } from "./schedule-history";
import { ScheduleTable } from "./schedule-table";
import { scheduleKeys } from "./query-keys";

/**
 * The Instalment schedule section of a booking (FIN-002, D-080). The parent renders it only when the caller has
 * finance.view and sensitive.customer_payments, so no /schedule request is made otherwise. Figures are the API's;
 * "Set" and "Revise" follow the server's `canEdit` flag.
 */
export function InstalmentScheduleSection({ bookingId }: { bookingId: string }) {
  const query = useQuery({
    queryKey: scheduleKeys.booking(bookingId),
    queryFn: ({ signal }) => schedulesApi.get(bookingId, signal),
  });
  const refused = isApiError(query.error) && query.error.status === 403;

  return (
    <section aria-labelledby="schedule-heading" className="space-y-4">
      <h2 id="schedule-heading" className="text-lg font-semibold text-foreground">
        Instalment schedule
      </h2>
      {query.isPending ? <LoadingState label="Loading instalment schedule" /> : null}
      {refused ? <RefusedNote /> : null}
      {query.isError && !refused ? (
        <ApiErrorView error={query.error} onRetry={() => void query.refetch()} />
      ) : null}
      {query.data ? <ScheduleBody bookingId={bookingId} schedule={query.data} /> : null}
    </section>
  );
}

/** The server refused the schedule: a quiet note, and the grants are re-read (as for payments). */
function RefusedNote() {
  const queryClient = useQueryClient();
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
  }, [queryClient]);
  return (
    <p className="text-sm text-muted-foreground">
      You do not have permission to see the instalment schedule of this booking.
    </p>
  );
}

function ScheduleBody({ bookingId, schedule }: { bookingId: string; schedule: BookingSchedule }) {
  const [editing, setEditing] = useState(false);
  const current = schedule.current;
  const cancelled = schedule.bookingStatus === "CANCELLED";

  return (
    <div className="space-y-6">
      {cancelled ? (
        <p role="status" className="rounded-md bg-muted p-3 text-sm text-foreground">
          Booking cancelled. The schedule is kept for reference and cannot be changed.
        </p>
      ) : null}

      {current ? (
        <>
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
            <Figure label="Accepted booking amount" value={formatPaiseInr(schedule.totalPaise)} />
            <Figure label="Net received" value={formatPaiseInr(schedule.netReceivedPaise)} />
            <Figure label="Overdue" value={formatPaiseInr(current.overduePaise)} />
            <Figure
              label="Next due"
              value={
                current.nextDue
                  ? `${formatPaiseInr(current.nextDue.remainingPaise)} on ${formatCalendarDate(current.nextDue.dueDate)}`
                  : "None"
              }
              note={
                current.nextDue
                  ? `${current.nextDue.label}, instalment ${current.nextDue.seq}`
                  : undefined
              }
            />
          </dl>
          <p className="text-xs text-muted-foreground">
            Figures as of today, {formatCalendarDate(schedule.today)} (IST).
          </p>
          <ScheduleTable current={current} cancelled={cancelled} />
        </>
      ) : (
        <div className="space-y-3 rounded-md border border-dashed border-border p-4">
          <p className="text-sm font-medium text-foreground">No schedule yet</p>
          <p className="text-sm text-muted-foreground">
            Split the booking total into instalments with due dates. Payments are applied to them in
            due date order by the server.
          </p>
          {schedule.canEdit ? (
            <Button type="button" onClick={() => setEditing(true)}>
              Set schedule
            </Button>
          ) : null}
        </div>
      )}

      {current && schedule.canEdit ? (
        <div>
          <Button type="button" variant="outline" onClick={() => setEditing(true)}>
            Revise schedule
          </Button>
        </div>
      ) : null}

      <ScheduleHistory history={schedule.history} currentRevision={current?.revision} />

      {editing ? (
        <EditScheduleDialog
          bookingId={bookingId}
          schedule={schedule}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </div>
  );
}

function Figure({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note?: string | undefined;
}) {
  return (
    <div className="space-y-1">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium tabular-nums text-foreground">{value}</dd>
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
    </div>
  );
}
