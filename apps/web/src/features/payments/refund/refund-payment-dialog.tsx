import { zodResolver } from "@hookform/resolvers/zod";
import {
  PAYMENT_METHODS,
  type CancellationSettlement,
  type Payment,
  type PaymentReturnRequest,
} from "@ghar/contracts";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatCalendarDate } from "@/lib/format-date";
import { paymentsApi } from "../api/payments-api";
import { todayInIst } from "../dates";
import { createSubmissionKeys } from "../idempotency";
import { PAYMENT_METHOD_LABELS } from "../labels";
import { formatPaiseInr, isPositivePaise } from "../money";
import {
  ConfirmStepActions,
  PaymentField,
  PaymentMutationAlert,
} from "../shared/payment-dialog-parts";
import { hasRuleCode, refundExceedsDueMessage } from "../cancellation/cancellation-messages";
import { usePaymentWrite } from "../use-payment-write";
import {
  buildReturnBody,
  emptyRefundValues,
  refundFormSchema,
  refundPrefillAmount,
  type RefundFormValues,
  type ReturnBody,
} from "./refund-form";

export interface RefundPaymentDialogProps {
  bookingId: string;
  payment: Payment;
  /** The booking's cancellation settlement (FIN-006), null when none is set. Figures are the server's. */
  cancellation?: CancellationSettlement | null;
  onClose: () => void;
}

/** A refund refused by the cancellation settlement (422 exceeds_refund_due) gets its own copy. */
function RefundMutationAlert({
  error,
  refundDuePaise,
}: {
  error: unknown;
  refundDuePaise: string | undefined;
}) {
  if (error && refundDuePaise !== undefined && hasRuleCode(error, "exceeds_refund_due")) {
    return (
      <div
        role="alert"
        className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-danger"
      >
        {refundExceedsDueMessage(refundDuePaise)}
      </div>
    );
  }
  return <PaymentMutationAlert error={error} />;
}

/**
 * A separate dialog from "Record payment". Either a REFUND (money returned, up to the refundable amount the server
 * reports) or a REVERSAL (the entry was wrong; the whole payment, offered only while it has no returns). Each
 * submission carries its own idempotency key; the same key is reused only for a retry of the same body.
 */
export function RefundPaymentDialog({
  bookingId,
  payment,
  cancellation = null,
  onClose,
}: RefundPaymentDialogProps) {
  const [today] = useState(() => todayInIst());
  const [keys] = useState(() => createSubmissionKeys());
  const [review, setReview] = useState<ReturnBody | null>(null);
  const reversalAllowed = payment.returns.length === 0;
  const form = useForm<RefundFormValues>({
    resolver: zodResolver(refundFormSchema({ today, refundablePaise: payment.refundablePaise })),
    defaultValues: {
      ...emptyRefundValues(today),
      amount: refundPrefillAmount(payment, cancellation),
    },
  });
  const errors = form.formState.errors;
  const kind = useWatch({ control: form.control, name: "kind" });
  const write = usePaymentWrite(
    bookingId,
    (body: PaymentReturnRequest) => paymentsApi.refund(payment.id, body),
    () => onClose(),
  );
  const amount = formatPaiseInr(payment.amountPaise);

  const toReview = form.handleSubmit((values) => setReview(buildReturnBody(values)));

  const submit = () => {
    if (!review) return;
    write.mutate({ idempotencyKey: keys.keyFor(review), ...review });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Refund or reverse payment"
      description={`Receipt ${payment.receiptNumber ?? "not issued"}, ${amount} by ${PAYMENT_METHOD_LABELS[payment.method]}.`}
    >
      {review ? (
        <div className="space-y-4">
          <p className="text-sm text-foreground" role="status">
            {review.kind === "REVERSAL"
              ? `Reverse the ${amount} entry (receipt ${payment.receiptNumber ?? "not issued"})? A reversal cannot be undone; the entry stays in the history.`
              : `Refund ${formatPaiseInr(review.amountPaise)} to the customer by ${PAYMENT_METHOD_LABELS[review.method]} on ${formatCalendarDate(review.returnedOn)}? The refund stays in the history with its reason.`}
          </p>
          <RefundMutationAlert
            error={write.isError ? write.error : undefined}
            refundDuePaise={cancellation?.refundDuePaise}
          />
          <ConfirmStepActions
            submitLabel={review.kind === "REVERSAL" ? "Confirm reversal" : "Confirm refund"}
            pendingLabel="Saving..."
            pending={write.isPending}
            onBack={() => setReview(null)}
            onSubmit={submit}
          />
        </div>
      ) : (
        <form
          noValidate
          onSubmit={toReview}
          className="space-y-4"
          aria-label="Refund or reverse payment"
        >
          {reversalAllowed ? (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-foreground">What happens</legend>
              <label className="flex items-center gap-2 text-sm">
                <input type="radio" value="REFUND" {...form.register("kind")} /> Refund money to the
                customer
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="radio" value="REVERSAL" {...form.register("kind")} /> Reverse an
                incorrect entry
              </label>
            </fieldset>
          ) : null}

          {kind === "REFUND" ? (
            <>
              <p className="text-sm text-muted-foreground">
                Still refundable:{" "}
                <span className="font-medium text-foreground">
                  {formatPaiseInr(payment.refundablePaise)}
                </span>
              </p>
              {cancellation && isPositivePaise(cancellation.refundDuePaise) ? (
                <p className="text-sm text-muted-foreground">
                  Refund due under the cancellation settlement:{" "}
                  <span className="font-medium text-foreground">
                    {formatPaiseInr(cancellation.refundDuePaise)}
                  </span>
                </p>
              ) : null}
              <PaymentField
                id="refund-amount"
                label="Amount to refund (₹)"
                error={errors.amount?.message}
              >
                <Input
                  id="refund-amount"
                  inputMode="decimal"
                  autoComplete="off"
                  aria-invalid={errors.amount ? true : undefined}
                  aria-describedby={errors.amount ? "refund-amount-error" : undefined}
                  {...form.register("amount")}
                />
              </PaymentField>
              <PaymentField id="refund-method" label="Method" error={errors.method?.message}>
                <Select
                  id="refund-method"
                  aria-invalid={errors.method ? true : undefined}
                  aria-describedby={errors.method ? "refund-method-error" : undefined}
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
              <PaymentField
                id="refund-returned-on"
                label="Date returned"
                error={errors.returnedOn?.message}
              >
                <Input
                  id="refund-returned-on"
                  type="date"
                  max={today}
                  aria-invalid={errors.returnedOn ? true : undefined}
                  aria-describedby={errors.returnedOn ? "refund-returned-on-error" : undefined}
                  {...form.register("returnedOn")}
                />
              </PaymentField>
              <PaymentField
                id="refund-reference"
                label="Reference (optional)"
                error={errors.reference?.message}
              >
                <Input id="refund-reference" autoComplete="off" {...form.register("reference")} />
              </PaymentField>
            </>
          ) : (
            <p className="text-sm text-foreground">
              The whole payment of <span className="font-medium">{amount}</span> is reversed. No
              amount is entered.
            </p>
          )}

          <PaymentField id="refund-reason" label="Reason" error={errors.reason?.message}>
            <Textarea
              id="refund-reason"
              rows={3}
              maxLength={1000}
              aria-invalid={errors.reason ? true : undefined}
              aria-describedby={errors.reason ? "refund-reason-error" : undefined}
              {...form.register("reason")}
            />
          </PaymentField>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Review</Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
