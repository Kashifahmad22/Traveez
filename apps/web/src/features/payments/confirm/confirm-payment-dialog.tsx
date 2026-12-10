import { zodResolver } from "@hookform/resolvers/zod";
import type { ConfirmPaymentRequest, Payment } from "@ghar/contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatCalendarDate } from "@/lib/format-date";
import { paymentsApi } from "../api/payments-api";
import { isValidCalendarDate, todayInIst } from "../dates";
import { formatPaiseInr } from "../money";
import { usePaymentWrite } from "../use-payment-write";
import {
  ConfirmStepActions,
  PaymentField,
  PaymentMutationAlert,
} from "../shared/payment-dialog-parts";

export interface ConfirmPaymentDialogProps {
  bookingId: string;
  payment: Payment;
  onClose: () => void;
}

interface ConfirmValues {
  receivedOn: string;
}

/** The day the money actually arrived. Not in the future; the server checks the rest. */
function confirmSchema(today: string) {
  return z.object({
    receivedOn: z.string().superRefine((value, ctx) => {
      if (!isValidCalendarDate(value)) {
        ctx.addIssue({ code: "custom", message: "Enter a valid date." });
      } else if (value > today) {
        ctx.addIssue({ code: "custom", message: "The date received cannot be in the future." });
      }
    }),
  });
}

/** PENDING to RECEIVED. Gives the payment a receipt number; the amount never changes. */
export function ConfirmPaymentDialog({ bookingId, payment, onClose }: ConfirmPaymentDialogProps) {
  const [today] = useState(() => todayInIst());
  const [received, setReceived] = useState<string | null>(null);
  const form = useForm<ConfirmValues>({
    resolver: zodResolver(confirmSchema(today)),
    defaultValues: { receivedOn: today },
  });
  const errors = form.formState.errors;
  const write = usePaymentWrite(
    bookingId,
    (body: ConfirmPaymentRequest) => paymentsApi.confirm(payment.id, body),
    () => onClose(),
  );
  const amount = formatPaiseInr(payment.amountPaise);

  return (
    <Dialog
      open
      onClose={onClose}
      title="Confirm payment received"
      description={`${amount} recorded as pending on ${formatCalendarDate(payment.paidOn)}.`}
    >
      {received ? (
        <div className="space-y-4">
          <p className="text-sm text-foreground" role="status">
            Confirm {amount} as received on {formatCalendarDate(received)}? A receipt number is
            issued once it is confirmed.
          </p>
          <PaymentMutationAlert error={write.isError ? write.error : undefined} />
          <ConfirmStepActions
            submitLabel="Confirm received"
            pendingLabel="Confirming..."
            pending={write.isPending}
            onBack={() => setReceived(null)}
            onSubmit={() => write.mutate({ receivedOn: received })}
          />
        </div>
      ) : (
        <form
          noValidate
          aria-label="Confirm payment received"
          className="space-y-4"
          onSubmit={form.handleSubmit((values) => setReceived(values.receivedOn))}
        >
          <PaymentField
            id="confirm-received-on"
            label="Date received"
            error={errors.receivedOn?.message}
          >
            <Input
              id="confirm-received-on"
              type="date"
              max={today}
              aria-invalid={errors.receivedOn ? true : undefined}
              aria-describedby={errors.receivedOn ? "confirm-received-on-error" : undefined}
              {...form.register("receivedOn")}
            />
          </PaymentField>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-10 items-center rounded-md border border-border bg-surface px-4 text-sm hover:bg-muted"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex h-10 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-foreground hover:bg-accent-hover"
            >
              Review
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
