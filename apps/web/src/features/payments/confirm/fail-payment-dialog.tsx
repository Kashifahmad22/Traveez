import { zodResolver } from "@hookform/resolvers/zod";
import type { FailPaymentRequest, Payment } from "@ghar/contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Dialog } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { formatCalendarDate } from "@/lib/format-date";
import { paymentsApi } from "../api/payments-api";
import { PAYMENT_METHOD_LABELS } from "../labels";
import { formatPaiseInr } from "../money";
import { usePaymentWrite } from "../use-payment-write";
import {
  ConfirmStepActions,
  PaymentField,
  PaymentMutationAlert,
} from "../shared/payment-dialog-parts";

export const FAIL_REASON_MIN = 5;
export const FAIL_REASON_MAX = 1000;

const failSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(FAIL_REASON_MIN, `Give a reason of at least ${FAIL_REASON_MIN} characters.`)
    .max(FAIL_REASON_MAX, `Keep the reason to ${FAIL_REASON_MAX} characters.`),
});
type FailValues = z.infer<typeof failSchema>;

export interface FailPaymentDialogProps {
  bookingId: string;
  payment: Payment;
  onClose: () => void;
}

/** PENDING to FAILED (bounced, or entered by mistake). The reason is mandatory and stays in the history. */
export function FailPaymentDialog({ bookingId, payment, onClose }: FailPaymentDialogProps) {
  const [reason, setReason] = useState<string | null>(null);
  const form = useForm<FailValues>({
    resolver: zodResolver(failSchema),
    defaultValues: { reason: "" },
  });
  const errors = form.formState.errors;
  const write = usePaymentWrite(
    bookingId,
    (body: FailPaymentRequest) => paymentsApi.fail(payment.id, body),
    () => onClose(),
  );
  const amount = formatPaiseInr(payment.amountPaise);

  return (
    <Dialog
      open
      onClose={onClose}
      title="Mark payment as failed"
      description={`${amount} by ${PAYMENT_METHOD_LABELS[payment.method]}, entered ${formatCalendarDate(payment.paidOn)}.`}
    >
      {reason !== null ? (
        <div className="space-y-4">
          <p className="text-sm text-foreground" role="status">
            Mark this {amount} entry as failed? It stays in the history and is not counted as
            received.
          </p>
          <PaymentMutationAlert error={write.isError ? write.error : undefined} />
          <ConfirmStepActions
            submitLabel="Mark as failed"
            pendingLabel="Saving..."
            pending={write.isPending}
            onBack={() => setReason(null)}
            onSubmit={() => write.mutate({ reason })}
          />
        </div>
      ) : (
        <form
          noValidate
          aria-label="Mark payment as failed"
          className="space-y-4"
          onSubmit={form.handleSubmit((values) => setReason(values.reason))}
        >
          <PaymentField
            id="fail-reason"
            label="Reason"
            error={errors.reason?.message}
            hint="For example: cheque bounced, or entered against the wrong booking."
          >
            <Textarea
              id="fail-reason"
              rows={3}
              maxLength={FAIL_REASON_MAX}
              aria-invalid={errors.reason ? true : undefined}
              aria-describedby={errors.reason ? "fail-reason-error" : undefined}
              {...form.register("reason")}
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
