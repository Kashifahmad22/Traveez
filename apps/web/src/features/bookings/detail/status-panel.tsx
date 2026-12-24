import { zodResolver } from "@hookform/resolvers/zod";
import { type BookingDetail, type BookingStatus } from "@ghar/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { bookingsApi } from "../api/bookings-api";
import { BOOKING_STATUS_LABELS, STATUS_ACTION_LABELS } from "../labels";
import { BookingMutationAlert } from "./booking-mutation-alert";
import { invalidateBookingMoneyViews, useBookingWrite } from "./use-booking-write";

interface MoveVars {
  to: BookingStatus;
  reason?: string;
}

/**
 * Status moves offered by the API (`allowedTransitions`), one button each. Every move asks for confirmation;
 * cancelling also needs a reason. Renders nothing when the API offers no move.
 */
export function StatusPanel({ booking }: { booking: BookingDetail }) {
  const [pending, setPending] = useState<BookingStatus | undefined>();
  if (booking.allowedTransitions.length === 0) return null;
  return (
    <section aria-labelledby="status-heading" className="space-y-3">
      <h2 id="status-heading" className="text-lg font-semibold text-foreground">
        Status
      </h2>
      <p className="text-sm text-foreground">
        Currently <span className="font-medium">{BOOKING_STATUS_LABELS[booking.status]}</span>.
      </p>
      <div className="flex flex-wrap gap-2">
        {booking.allowedTransitions.map((to) => (
          <Button
            key={to}
            type="button"
            variant={to === "CANCELLED" ? "outline" : "default"}
            onClick={() => setPending(to)}
          >
            {STATUS_ACTION_LABELS[to]}
          </Button>
        ))}
      </div>
      {pending === "CANCELLED" ? (
        <CancelDialog booking={booking} onClose={() => setPending(undefined)} />
      ) : pending ? (
        <ConfirmMoveDialog booking={booking} to={pending} onClose={() => setPending(undefined)} />
      ) : null}
    </section>
  );
}

function useMove(booking: BookingDetail, onDone: () => void) {
  const queryClient = useQueryClient();
  return useBookingWrite(
    booking.id,
    (vars: MoveVars) =>
      bookingsApi.changeStatus(booking.id, {
        expectedVersion: booking.version,
        to: vars.to,
        ...(vars.reason === undefined ? {} : { reason: vars.reason }),
      }),
    () => {
      invalidateBookingMoneyViews(queryClient, booking.id);
      onDone();
    },
  );
}

function ConfirmMoveDialog({
  booking,
  to,
  onClose,
}: {
  booking: BookingDetail;
  to: BookingStatus;
  onClose: () => void;
}) {
  const move = useMove(booking, onClose);
  return (
    <Dialog
      open
      onClose={onClose}
      title={STATUS_ACTION_LABELS[to]}
      description={`Booking ${booking.number} moves from ${BOOKING_STATUS_LABELS[booking.status]} to ${BOOKING_STATUS_LABELS[to]}.`}
    >
      <div className="space-y-4">
        {move.isError ? <BookingMutationAlert error={move.error} bookingId={booking.id} /> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Back
          </Button>
          <Button type="button" disabled={move.isPending} onClick={() => move.mutate({ to })}>
            {move.isPending ? "Saving..." : STATUS_ACTION_LABELS[to]}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

const REASON_MIN = 5;
const REASON_MAX = 1000;
const cancelSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(REASON_MIN, `Give a reason of at least ${REASON_MIN} characters.`)
    .max(REASON_MAX, `Keep the reason to ${REASON_MAX} characters.`),
});
type CancelValues = z.infer<typeof cancelSchema>;

function CancelDialog({ booking, onClose }: { booking: BookingDetail; onClose: () => void }) {
  const move = useMove(booking, onClose);
  const form = useForm<CancelValues>({
    resolver: zodResolver(cancelSchema),
    defaultValues: { reason: "" },
  });
  const errors = form.formState.errors;
  const submit = form.handleSubmit((values) =>
    move.mutate({ to: "CANCELLED", reason: values.reason }),
  );

  return (
    <Dialog
      open
      onClose={onClose}
      title="Cancel booking"
      description={`Booking ${booking.number} will be cancelled. Cancelled bookings cannot be reopened. The reason stays in the history.`}
    >
      <form noValidate onSubmit={submit} className="space-y-4" aria-label="Cancel booking">
        <div className="space-y-2">
          <Label htmlFor="cancel-reason">Reason for cancelling</Label>
          <Textarea
            id="cancel-reason"
            rows={3}
            maxLength={REASON_MAX}
            aria-invalid={errors.reason ? true : undefined}
            aria-describedby="cancel-reason-error"
            {...form.register("reason")}
          />
          <FieldError id="cancel-reason-error" message={errors.reason?.message} />
        </div>
        {move.isError ? <BookingMutationAlert error={move.error} bookingId={booking.id} /> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Back
          </Button>
          <Button type="submit" disabled={move.isPending}>
            {move.isPending ? "Cancelling..." : STATUS_ACTION_LABELS.CANCELLED}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
