import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { todayInIst } from "@/features/payments/dates";
import { createSubmissionKeys } from "@/features/payments/idempotency";
import { invoicesApi, type InvoiceDetail } from "../api/invoices-api";
import { DRAFT_BANNER_NOTE } from "../labels";
import { invoiceWriteMessage } from "../messages";
import { invoiceKeys } from "../query-keys";
import { STATE_CODE_OPTIONS } from "../state-codes";
import {
  buildIssueInvoiceBody,
  emptyIssueInvoiceValues,
  issueInvoiceFormSchema,
  type IssueInvoiceBody,
  type IssueInvoiceValues,
} from "../forms";
import { InvoiceAlert, InvoiceField } from "../shared/form-parts";

export interface IssueInvoiceDialogProps {
  bookingId: string;
  bookingNumber: string;
  onIssued: (invoice: InvoiceDetail) => void;
  onClose: () => void;
}

/**
 * Issues a draft invoice for a booking (FIN-004, D-092). Mounted only while open, so each opening gets its own
 * idempotency key; a retry of the same body reuses it. The billing address is optional here (the customer's GSTIN is
 * not on the booking page); the server answers billing_address_required when one is needed.
 */
export function IssueInvoiceDialog({
  bookingId,
  bookingNumber,
  onIssued,
  onClose,
}: IssueInvoiceDialogProps) {
  const [today] = useState(() => todayInIst());
  const [keys] = useState(() => createSubmissionKeys());
  const queryClient = useQueryClient();
  const form = useForm<IssueInvoiceValues>({
    resolver: zodResolver(issueInvoiceFormSchema(today)),
    defaultValues: emptyIssueInvoiceValues(today),
  });
  const errors = form.formState.errors;
  const write = useMutation({
    mutationFn: (body: IssueInvoiceBody) =>
      invoicesApi.issue(bookingId, { idempotencyKey: keys.keyFor(body), ...body }),
    onSuccess: (invoice) => {
      void queryClient.invalidateQueries({ queryKey: invoiceKeys.all });
      onIssued(invoice);
    },
  });

  const submit = form.handleSubmit((values) => write.mutate(buildIssueInvoiceBody(values)));

  return (
    <Dialog
      open
      onClose={onClose}
      title="Issue draft invoice"
      description={`Booking ${bookingNumber}.`}
      size="lg"
    >
      <form noValidate onSubmit={submit} className="space-y-4" aria-label="Issue draft invoice">
        <p className="text-sm font-medium text-foreground">{DRAFT_BANNER_NOTE}</p>
        <InvoiceField id="invoice-date" label="Invoice date" error={errors.invoiceDate?.message}>
          <Input
            id="invoice-date"
            type="date"
            max={today}
            aria-invalid={errors.invoiceDate ? true : undefined}
            aria-describedby={errors.invoiceDate ? "invoice-date-error" : undefined}
            {...form.register("invoiceDate")}
          />
        </InvoiceField>
        <fieldset className="space-y-4 rounded-md border border-border p-3">
          <legend className="px-1 text-sm font-medium text-foreground">Billing address</legend>
          <p className="text-xs text-muted-foreground">
            Needed when the customer has a GST number. Leave it empty otherwise.
          </p>
          <InvoiceField id="invoice-line1" label="Address line 1" error={errors.line1?.message}>
            <Input
              id="invoice-line1"
              autoComplete="address-line1"
              aria-invalid={errors.line1 ? true : undefined}
              aria-describedby={errors.line1 ? "invoice-line1-error" : undefined}
              {...form.register("line1")}
            />
          </InvoiceField>
          <InvoiceField
            id="invoice-line2"
            label="Address line 2 (optional)"
            error={errors.line2?.message}
          >
            <Input id="invoice-line2" autoComplete="address-line2" {...form.register("line2")} />
          </InvoiceField>
          <InvoiceField id="invoice-city" label="City" error={errors.city?.message}>
            <Input
              id="invoice-city"
              autoComplete="address-level2"
              aria-invalid={errors.city ? true : undefined}
              aria-describedby={errors.city ? "invoice-city-error" : undefined}
              {...form.register("city")}
            />
          </InvoiceField>
          <InvoiceField
            id="invoice-state"
            label="State (optional)"
            error={errors.stateCode?.message}
          >
            <Select id="invoice-state" {...form.register("stateCode")}>
              <option value="">Choose a state</option>
              {STATE_CODE_OPTIONS.map((state) => (
                <option key={state.code} value={state.code}>
                  {state.name}
                </option>
              ))}
            </Select>
          </InvoiceField>
          <InvoiceField id="invoice-pincode" label="PIN code" error={errors.pincode?.message}>
            <Input
              id="invoice-pincode"
              inputMode="numeric"
              autoComplete="postal-code"
              aria-invalid={errors.pincode ? true : undefined}
              aria-describedby={errors.pincode ? "invoice-pincode-error" : undefined}
              {...form.register("pincode")}
            />
          </InvoiceField>
        </fieldset>
        <InvoiceAlert message={write.isError ? invoiceWriteMessage(write.error) : undefined} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={write.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={write.isPending}>
            {write.isPending ? "Issuing..." : "Issue invoice"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
