import { zodResolver } from "@hookform/resolvers/zod";
import type { BookingService } from "@ghar/contracts";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { bookingServicesApi } from "./booking-services-api";
import { SERVICE_CATEGORY_LABELS, transitionLabel, transitionNotice } from "./labels";
import { ServiceWriteAlert } from "./service-write-alert";
import type { MoveTarget } from "./types";
import { useServiceWrite } from "./use-service-write";

interface MoveDialogProps {
  bookingId: string;
  service: BookingService;
  onClose: () => void;
  onDone: (notice: string) => void;
}

const REASON_MIN = 5;
const REASON_MAX = 500;
const reasonSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(REASON_MIN, `Give a reason of at least ${REASON_MIN} characters.`)
    .max(REASON_MAX, `Keep the reason to ${REASON_MAX} characters.`),
});
type ReasonValues = z.infer<typeof reasonSchema>;

const CONFIRMATION_MAX = 100;
const confirmSchema = z.object({
  confirmationRef: z
    .string()
    .trim()
    .min(1, "Enter the supplier's confirmation reference.")
    .max(CONFIRMATION_MAX, `Keep the reference to ${CONFIRMATION_MAX} characters.`),
});
type ConfirmValues = z.infer<typeof confirmSchema>;

function serviceLine(service: BookingService): string {
  return `Line ${service.lineNo}: ${SERVICE_CATEGORY_LABELS[service.category]}, ${service.description}`;
}

/** Confirm a service: the supplier's confirmation reference is required and sent with the move. */
export function ConfirmServiceDialog({ bookingId, service, onClose, onDone }: MoveDialogProps) {
  const move = useServiceWrite(
    bookingId,
    (values: ConfirmValues) =>
      bookingServicesApi.changeStatus(bookingId, service.id, {
        expectedVersion: service.version,
        status: "CONFIRMED",
        confirmationRef: values.confirmationRef,
      }),
    () => onDone(transitionNotice(service.status, "CONFIRMED")),
  );
  const form = useForm<ConfirmValues>({
    resolver: zodResolver(confirmSchema),
    defaultValues: { confirmationRef: "" },
  });
  const errors = form.formState.errors;
  const submit = form.handleSubmit((values) => move.mutate(values));

  return (
    <Dialog open onClose={onClose} title="Confirm service" description={serviceLine(service)}>
      <form noValidate onSubmit={submit} className="space-y-4" aria-label="Confirm service">
        <div className="space-y-2">
          <Label htmlFor={`confirm-ref-${service.id}`}>Confirmation reference</Label>
          <Input
            id={`confirm-ref-${service.id}`}
            maxLength={CONFIRMATION_MAX}
            aria-invalid={errors.confirmationRef ? true : undefined}
            aria-describedby={`confirm-ref-${service.id}-error`}
            {...form.register("confirmationRef")}
          />
          <FieldError
            id={`confirm-ref-${service.id}-error`}
            message={errors.confirmationRef?.message}
          />
        </div>
        {move.isError ? <ServiceWriteAlert error={move.error} bookingId={bookingId} /> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Back
          </Button>
          <Button type="submit" disabled={move.isPending}>
            {move.isPending ? "Saving..." : "Confirm service"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Mark a service failed or cancel it. Both need a reason (5 to 500 characters), kept in the history. */
export function ReasonMoveDialog({
  bookingId,
  service,
  to,
  onClose,
  onDone,
}: MoveDialogProps & { to: Extract<MoveTarget, "FAILED" | "CANCELLED"> }) {
  const label = transitionLabel(service.status, to);
  const move = useServiceWrite(
    bookingId,
    (values: ReasonValues) =>
      bookingServicesApi.changeStatus(bookingId, service.id, {
        expectedVersion: service.version,
        status: to,
        reason: values.reason,
      }),
    () => onDone(transitionNotice(service.status, to)),
  );
  const form = useForm<ReasonValues>({
    resolver: zodResolver(reasonSchema),
    defaultValues: { reason: "" },
  });
  const errors = form.formState.errors;
  const submit = form.handleSubmit((values) => move.mutate(values));

  return (
    <Dialog open onClose={onClose} title={label} description={serviceLine(service)}>
      <form noValidate onSubmit={submit} className="space-y-4" aria-label={label}>
        <div className="space-y-2">
          <Label htmlFor={`reason-${service.id}`}>Reason</Label>
          <Textarea
            id={`reason-${service.id}`}
            rows={3}
            maxLength={REASON_MAX}
            aria-invalid={errors.reason ? true : undefined}
            aria-describedby={`reason-${service.id}-error`}
            {...form.register("reason")}
          />
          <FieldError id={`reason-${service.id}-error`} message={errors.reason?.message} />
        </div>
        {move.isError ? <ServiceWriteAlert error={move.error} bookingId={bookingId} /> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Back
          </Button>
          <Button type="submit" disabled={move.isPending}>
            {move.isPending ? "Saving..." : label}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
