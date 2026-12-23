import { useState, type FormEvent } from "react";
import type { SupplierBillDetail, SupplierPayment } from "@ghar/contracts";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { supplierBillsApi } from "../api/supplier-bills-api";
import { useBillWrite } from "../use-bill-write";
import { BillField, describedBy } from "./bill-field";
import { BillMutationAlert } from "./mutation-alert";
import { formatCalendarDate } from "@/lib/format-date";

/** The contract's reason: 5 to 500 characters once trimmed. */
export const REASON_MIN = 5;
export const REASON_MAX = 500;

export function reasonError(value: string): string | undefined {
  const text = value.trim();
  if (text.length < REASON_MIN) return `Give a reason of at least ${REASON_MIN} characters.`;
  if (text.length > REASON_MAX) return `Keep the reason to ${REASON_MAX} characters.`;
  return undefined;
}

interface ReasonDialogProps {
  idPrefix: string;
  title: string;
  description: string;
  submitLabel: string;
  pending: boolean;
  error: unknown;
  onSubmit: (reason: string) => void;
  onClose: () => void;
}

/** A dialog with one required reason. The reason is trimmed before it is sent. */
function ReasonDialog({
  idPrefix,
  title,
  description,
  submitLabel,
  pending,
  error,
  onSubmit,
  onClose,
}: ReasonDialogProps) {
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const message = touched ? reasonError(reason) : undefined;
  const id = `${idPrefix}-reason`;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTouched(true);
    if (reasonError(reason)) return;
    onSubmit(reason.trim());
  };

  return (
    <Dialog open onClose={onClose} title={title} description={description}>
      <form noValidate onSubmit={submit} className="space-y-4" aria-label={title}>
        <BillField id={id} label="Reason" error={message} hint="Kept on record with the change.">
          <Textarea
            id={id}
            rows={3}
            required
            aria-required="true"
            aria-invalid={message ? true : undefined}
            aria-describedby={describedBy(id, message, true)}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </BillField>
        <BillMutationAlert error={error} kind="other" />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            Back
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "Saving..." : submitLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Cancels a bill (finance.edit). The API refuses it once anything is settled. */
export function CancelBillDialog({
  bill,
  onClose,
  onDone,
}: {
  bill: SupplierBillDetail;
  onClose: () => void;
  onDone: (bill: SupplierBillDetail) => void;
}) {
  const write = useBillWrite((reason: string) => supplierBillsApi.cancel(bill.id, reason), onDone);
  return (
    <ReasonDialog
      idPrefix="cancel-bill"
      title="Cancel bill"
      description={`Bill ${bill.billNo}. A bill is cancelled, not edited: it stays on record and can only be cancelled while nothing is settled.`}
      submitLabel="Cancel bill"
      pending={write.isPending}
      error={write.isError ? write.error : undefined}
      onSubmit={(reason) => write.mutate(reason)}
      onClose={onClose}
    />
  );
}

/** Reverses one payment (finance.approve, once). The bill returned carries the new settlement. */
export function ReversePaymentDialog({
  billNo,
  payment,
  onClose,
  onDone,
}: {
  billNo: string;
  payment: SupplierPayment;
  onClose: () => void;
  onDone: (bill: SupplierBillDetail) => void;
}) {
  const write = useBillWrite(
    (reason: string) => supplierBillsApi.reversePayment(payment.id, reason),
    onDone,
  );
  return (
    <ReasonDialog
      idPrefix="reverse-payment"
      title="Reverse payment"
      description={`Bill ${billNo}, payment of ${formatCalendarDate(payment.paidOn)}. A payment can be reversed once; the reversal is kept on record with its reason.`}
      submitLabel="Reverse payment"
      pending={write.isPending}
      error={write.isError ? write.error : undefined}
      onSubmit={(reason) => write.mutate(reason)}
      onClose={onClose}
    />
  );
}
