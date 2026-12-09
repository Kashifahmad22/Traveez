import type { BookingDetail } from "@ghar/contracts";
import type { ReactNode } from "react";
import { formatPaiseInr } from "@/features/quotations/money";
import { formatCalendarDate, formatDateTime } from "@/lib/format-date";
import { ACCEPTANCE_CHANNEL_LABELS } from "../labels";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-sm text-foreground">{children}</dd>
    </div>
  );
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Acceptance as recorded by the employee. Nothing here is inferred from a link or a share. */
export function AcceptanceFacts({ booking }: { booking: BookingDetail }) {
  const { acceptance } = booking;
  return (
    <section aria-labelledby="acceptance-heading" className="space-y-3">
      <h2 id="acceptance-heading" className="text-lg font-semibold text-foreground">
        Acceptance
      </h2>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Field label="Accepted at">{formatDateTime(acceptance.acceptedAt)}</Field>
        <Field label="How">{ACCEPTANCE_CHANNEL_LABELS[acceptance.channel]}</Field>
        <Field label="Note">
          {acceptance.note ? (
            <span className="whitespace-pre-line">{acceptance.note}</span>
          ) : (
            <span className="text-muted-foreground">No note</span>
          )}
        </Field>
        <Field label="Recorded by">
          {acceptance.recordedBy.name} on {formatDateTime(acceptance.recordedAt)}
        </Field>
      </dl>
    </section>
  );
}

/** Trip dates and travellers from the booking's stored values. */
export function TripFacts({ booking }: { booking: BookingDetail }) {
  const { travellers } = booking;
  return (
    <section aria-labelledby="trip-heading" className="space-y-3">
      <h2 id="trip-heading" className="text-lg font-semibold text-foreground">
        Trip
      </h2>
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Field label="Travel dates">
          {booking.travelStart && booking.travelEnd
            ? `${formatCalendarDate(booking.travelStart)} to ${formatCalendarDate(booking.travelEnd)}`
            : "Not set"}
        </Field>
        <Field label="Travellers">
          {[
            count(travellers.adults, "adult", "adults"),
            count(travellers.children, "child", "children"),
            count(travellers.infants, "infant", "infants"),
          ].join(", ")}
        </Field>
        {booking.audience === "COMMERCIAL" ? (
          <Field label="Accepted total">{formatPaiseInr(booking.totalPaise)}</Field>
        ) : null}
      </dl>
    </section>
  );
}
