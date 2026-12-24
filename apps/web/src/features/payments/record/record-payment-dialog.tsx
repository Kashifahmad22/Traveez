import { zodResolver } from "@hookform/resolvers/zod";
import { PAYMENT_METHODS, type RecordPaymentRequest } from "@ghar/contracts";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatCalendarDate } from "@/lib/format-date";
import { paymentsApi } from "../api/payments-api";
import { PAYMENT_METHOD_LABELS } from "../labels";
import { todayInIst } from "../dates";
import { formatPaiseInr } from "../money";
import { TcsPreviewRegion } from "../tcs/tcs-preview-region";
import { createSubmissionKeys } from "../idempotency";
import { usePaymentWrite } from "../use-payment-write";
import {
  ConfirmStepActions,
  PaymentField,
  PaymentMutationAlert,
} from "../shared/payment-dialog-parts";
import {
  buildRecordBody,
  emptyRecordValues,
  tcsPreviewArgs,
  recordFormSchema,
  type RecordBody,
  type RecordFormValues,
} from "./record-form";

export interface RecordPaymentDialogProps {
  bookingId: string;
  bookingNumber: string;
  /** FIN-007: the booking collects TCS, or no payment exists yet (then the server answers "not applicable"). */
  mayCollectTcs: boolean;
  onClose: () => void;
}

/**
 * Records money received (or a pending cheque, etc.) against one booking. Two steps: the entry, then a summary
 * to confirm. This component is mounted only while the dialog is open, so each dialog gets a new idempotency
 * key, and a retry of the same submission reuses it.
 */
export function RecordPaymentDialog({
  bookingId,
  bookingNumber,
  mayCollectTcs,
  onClose,
}: RecordPaymentDialogProps) {
  const [today] = useState(() => todayInIst());
  const [keys] = useState(() => createSubmissionKeys());
  const [review, setReview] = useState<RecordBody | null>(null);
  const form = useForm<RecordFormValues>({
    resolver: zodResolver(recordFormSchema(today)),
    defaultValues: emptyRecordValues(today),
  });
  const errors = form.formState.errors;
  const [watchedAmount, watchedPaidOn, watchedStatus] = useWatch({
    control: form.control,
    name: ["amount", "paidOn", "status"],
  });
  const tcsArgs = mayCollectTcs
    ? tcsPreviewArgs({ amount: watchedAmount, paidOn: watchedPaidOn, status: watchedStatus }, today)
    : null;
  const write = usePaymentWrite(
    bookingId,
    (body: RecordPaymentRequest) => paymentsApi.record(bookingId, body),
    () => onClose(),
  );

  const toReview = form.handleSubmit((values) => setReview(buildRecordBody(values)));

  const submit = () => {
    if (!review) return;
    write.mutate({ idempotencyKey: keys.keyFor(review), ...review });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Record payment"
      description={`Booking ${bookingNumber}. The server checks the amount against the balance still due.`}
    >
      {review ? (
        <div className="space-y-4">
          <p className="text-sm text-foreground" role="status">
            {reviewSentence(review, bookingNumber)}
          </p>
          {review.status === "PENDING" ? (
            <p className="text-sm text-muted-foreground">
              A pending entry is not counted as received until it is confirmed.
            </p>
          ) : null}
          <PaymentMutationAlert error={write.isError ? write.error : undefined} />
          <ConfirmStepActions
            submitLabel="Record payment"
            pendingLabel="Recording..."
            pending={write.isPending}
            onBack={() => setReview(null)}
            onSubmit={submit}
          />
        </div>
      ) : (
        <form noValidate onSubmit={toReview} className="space-y-4" aria-label="Record payment">
          <PaymentField id="payment-amount" label="Amount (₹)" error={errors.amount?.message}>
            <Input
              id="payment-amount"
              inputMode="decimal"
              autoComplete="off"
              placeholder="e.g. 20,000.00"
              aria-invalid={errors.amount ? true : undefined}
              aria-describedby={errors.amount ? "payment-amount-error" : undefined}
              {...form.register("amount")}
            />
          </PaymentField>
          <PaymentField id="payment-method" label="Method" error={errors.method?.message}>
            <Select
              id="payment-method"
              aria-invalid={errors.method ? true : undefined}
              aria-describedby={errors.method ? "payment-method-error" : undefined}
              {...form.register("method")}
            >
              <option value="">Choose a method</option>
              {PAYMENT_METHODS.map((method) => (
                <option key={method} value={method}>
                  {PAYMENT_METHOD_LABELS[method]}
                </option>
              ))}
            </Select>
          </PaymentField>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-foreground">Status</legend>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" value="RECEIVED" {...form.register("status")} /> Received
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" value="PENDING" {...form.register("status")} /> Pending (e.g.
              cheque not cleared)
            </label>
          </fieldset>
          <PaymentField id="payment-paid-on" label="Payment date" error={errors.paidOn?.message}>
            <Input
              id="payment-paid-on"
              type="date"
              max={today}
              aria-invalid={errors.paidOn ? true : undefined}
              aria-describedby={errors.paidOn ? "payment-paid-on-error" : undefined}
              {...form.register("paidOn")}
            />
          </PaymentField>
          {mayCollectTcs ? (
            <TcsPreviewRegion
              bookingId={bookingId}
              amountPaise={tcsArgs?.amountPaise ?? null}
              receivedOn={tcsArgs?.receivedOn ?? null}
            />
          ) : null}
          <PaymentField
            id="payment-reference"
            label="Reference (optional)"
            error={errors.reference?.message}
            hint="UTR, cheque number or receipt reference."
          >
            <Input id="payment-reference" autoComplete="off" {...form.register("reference")} />
          </PaymentField>
          <PaymentField id="payment-note" label="Note (optional)" error={errors.note?.message}>
            <Textarea id="payment-note" rows={2} {...form.register("note")} />
          </PaymentField>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Review entry</Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

/** The one-line summary the user confirms, with the amount formatted by the shared formatter. */
export function reviewSentence(body: RecordBody, bookingNumber: string): string {
  const amount = formatPaiseInr(body.amountPaise);
  const verb = body.status === "PENDING" ? "as pending" : "received";
  return `Record ${amount} ${verb} by ${PAYMENT_METHOD_LABELS[body.method]} on ${formatCalendarDate(body.paidOn)} against ${bookingNumber}?`;
}
