import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { BookingPayments, CancellationSettlement } from "@ghar/contracts";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { isApiError } from "@/lib/api/errors";
import { paymentsApi } from "../api/payments-api";
import { paymentKeys } from "../query-keys";
import { PaymentField } from "../shared/payment-dialog-parts";
import { minorToInputText } from "@/features/quotations/money";
import { cancellationSaveMessage } from "./cancellation-messages";
import {
  buildCancellationBody,
  cancellationFormSchema,
  CHARGE_REASON_MAX,
  emptyCancellationValues,
  type CancellationFormValues,
} from "./cancellation-form";

export interface CancellationDialogProps {
  bookingId: string;
  cancellation: CancellationSettlement | null;
  onClose: () => void;
  onSaved: () => void;
}

/**
 * "Cancellation charge": records a new revision of the charge the agency keeps from a cancelled booking. The charge
 * is typed in rupees and sent as paise; expectedRevision is the revision the page shows (0 for the first). On success
 * the payments view is replaced with the response. On a 409 the payments view is re-read; the dialog stays open and
 * the next save uses the revision that was re-read.
 */
export function CancellationDialog({
  bookingId,
  cancellation,
  onClose,
  onSaved,
}: CancellationDialogProps) {
  const queryClient = useQueryClient();
  const form = useForm<CancellationFormValues>({
    resolver: zodResolver(cancellationFormSchema),
    defaultValues: emptyCancellationValues(
      cancellation ? minorToInputText(cancellation.chargePaise, 2) : "",
    ),
  });
  const errors = form.formState.errors;
  const write = useMutation({
    // The mutation reads the revision from the latest props, so a refetch after a 409 is what the next save sends.
    mutationFn: (values: CancellationFormValues) =>
      paymentsApi.settleCancellation(
        bookingId,
        buildCancellationBody(values, cancellation?.revision ?? 0),
      ),
    onSuccess: (data: BookingPayments) => {
      queryClient.setQueryData(paymentKeys.booking(bookingId), data);
      onSaved();
    },
    onError: (error) => {
      if (isApiError(error) && error.status === 409) {
        void queryClient.invalidateQueries({ queryKey: paymentKeys.booking(bookingId) });
      }
    },
  });
  const saveMessage = write.isError ? cancellationSaveMessage(write.error) : null;

  return (
    <Dialog
      open
      onClose={onClose}
      title="Cancellation charge"
      description="The part of the booking the agency keeps. Enter 0 to keep nothing."
    >
      <form
        noValidate
        aria-label="Cancellation charge"
        className="space-y-4"
        onSubmit={form.handleSubmit((values) => write.mutate(values))}
      >
        {saveMessage ? (
          <div
            role="alert"
            className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-danger"
          >
            {saveMessage}
          </div>
        ) : null}
        <PaymentField id="cancellation-charge" label="Charge (₹)" error={errors.charge?.message}>
          <Input
            id="cancellation-charge"
            inputMode="decimal"
            autoComplete="off"
            aria-invalid={errors.charge ? true : undefined}
            aria-describedby={errors.charge ? "cancellation-charge-error" : undefined}
            {...form.register("charge")}
          />
        </PaymentField>
        <PaymentField id="cancellation-reason" label="Reason" error={errors.reason?.message}>
          <Textarea
            id="cancellation-reason"
            rows={3}
            maxLength={CHARGE_REASON_MAX}
            aria-invalid={errors.reason ? true : undefined}
            aria-describedby={errors.reason ? "cancellation-reason-error" : undefined}
            {...form.register("reason")}
          />
        </PaymentField>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={write.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={write.isPending}>
            {write.isPending ? "Saving..." : "Save charge"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
