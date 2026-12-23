import { useState, type FormEvent } from "react";
import { PAYMENT_METHODS, type SupplierBillDetail } from "@ghar/contracts";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { todayInIst } from "@/features/payments/dates";
import { createSubmissionKeys } from "@/features/payments/idempotency";
import { PAYMENT_METHOD_LABELS } from "@/features/payments/labels";
import { BillMutationAlert } from "./mutation-alert";
import { supplierBillsApi, type RecordSupplierPaymentRequestBody } from "../api/supplier-bills-api";
import { useBillWrite } from "../use-bill-write";
import { BillField, describedBy } from "./bill-field";
import {
  buildPaymentBody,
  emptyPaymentValues,
  type PaymentFieldErrors,
  type PaymentFormValues,
} from "./payment-form";

export interface RecordPaymentDialogProps {
  bill: SupplierBillDetail;
  onClose: () => void;
  onDone: (bill: SupplierBillDetail) => void;
}

/**
 * Records a payment against one bill. Mounted only while open, so each opening gets a new idempotency key; a retry of
 * the same body reuses it (the server answers a replay with 200). The fields follow the bill's currency: TDS for INR,
 * INR paid for every other currency. Nothing here computes the settlement or the outstanding amount.
 */
export function RecordPaymentDialog({ bill, onClose, onDone }: RecordPaymentDialogProps) {
  const [today] = useState(() => todayInIst());
  const [keys] = useState(() => createSubmissionKeys());
  const [values, setValues] = useState<PaymentFormValues>(() => emptyPaymentValues(today));
  const [errors, setErrors] = useState<PaymentFieldErrors>({});
  const isInr = bill.currency === "INR";
  const write = useBillWrite(
    (body: RecordSupplierPaymentRequestBody) => supplierBillsApi.recordPayment(bill.id, body),
    onDone,
  );

  const set = (field: keyof PaymentFormValues) => (event: { target: { value: string } }) =>
    setValues((prev) => ({ ...prev, [field]: event.target.value }));

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const built = buildPaymentBody(values, bill.currency, today);
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    write.mutate({ ...built.body, idempotencyKey: keys.keyFor(built.body) });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Record payment"
      description={`Bill ${bill.billNo}, in ${bill.currency}. The server checks the amount against the balance still due.`}
    >
      <form noValidate onSubmit={submit} className="space-y-4" aria-label="Record payment form">
        <BillField
          id="bill-payment-amount"
          label="Amount"
          error={errors.amount}
          hint={`In ${bill.currency}, the bill's currency.`}
        >
          <Input
            id="bill-payment-amount"
            inputMode="decimal"
            autoComplete="off"
            placeholder="e.g. 20,000.00"
            aria-invalid={errors.amount ? true : undefined}
            aria-describedby={describedBy("bill-payment-amount", errors.amount, true)}
            value={values.amount}
            onChange={set("amount")}
          />
        </BillField>
        {isInr ? (
          <BillField
            id="bill-payment-tds"
            label="TDS deducted"
            error={errors.tds}
            hint="Optional, in rupees. Recorded as entered and counted towards settling the bill."
          >
            <Input
              id="bill-payment-tds"
              inputMode="decimal"
              autoComplete="off"
              aria-invalid={errors.tds ? true : undefined}
              aria-describedby={describedBy("bill-payment-tds", errors.tds, true)}
              value={values.tds}
              onChange={set("tds")}
            />
          </BillField>
        ) : (
          <BillField
            id="bill-payment-inr"
            label="INR paid"
            error={errors.inrPaid}
            hint="Required. The rupees actually paid for this bill, kept for the FX report."
          >
            <Input
              id="bill-payment-inr"
              inputMode="decimal"
              autoComplete="off"
              aria-invalid={errors.inrPaid ? true : undefined}
              aria-describedby={describedBy("bill-payment-inr", errors.inrPaid, true)}
              value={values.inrPaid}
              onChange={set("inrPaid")}
            />
          </BillField>
        )}
        <BillField id="bill-payment-paid-on" label="Paid on" error={errors.paidOn}>
          <Input
            id="bill-payment-paid-on"
            type="date"
            max={today}
            aria-invalid={errors.paidOn ? true : undefined}
            aria-describedby={describedBy("bill-payment-paid-on", errors.paidOn)}
            value={values.paidOn}
            onChange={set("paidOn")}
          />
        </BillField>
        <BillField id="bill-payment-method" label="Method" error={errors.method}>
          <Select
            id="bill-payment-method"
            aria-invalid={errors.method ? true : undefined}
            aria-describedby={describedBy("bill-payment-method", errors.method)}
            value={values.method}
            onChange={set("method")}
          >
            <option value="">Choose a method</option>
            {PAYMENT_METHODS.map((method) => (
              <option key={method} value={method}>
                {PAYMENT_METHOD_LABELS[method]}
              </option>
            ))}
          </Select>
        </BillField>
        <BillField
          id="bill-payment-reference"
          label="Reference"
          error={errors.reference}
          hint="UTR, cheque number or receipt reference."
        >
          <Input
            id="bill-payment-reference"
            autoComplete="off"
            maxLength={100}
            aria-invalid={errors.reference ? true : undefined}
            aria-describedby={describedBy("bill-payment-reference", errors.reference, true)}
            value={values.reference}
            onChange={set("reference")}
          />
        </BillField>
        <BillField id="bill-payment-notes" label="Notes" error={errors.notes}>
          <Textarea
            id="bill-payment-notes"
            rows={2}
            aria-invalid={errors.notes ? true : undefined}
            aria-describedby={describedBy("bill-payment-notes", errors.notes)}
            value={values.notes}
            onChange={set("notes")}
          />
        </BillField>
        <BillMutationAlert error={write.isError ? write.error : undefined} kind="payment" />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={write.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={write.isPending}>
            {write.isPending ? "Recording..." : "Record payment"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
