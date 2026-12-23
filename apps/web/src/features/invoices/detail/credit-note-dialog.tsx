import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { todayInIst } from "@/features/payments/dates";
import { createSubmissionKeys } from "@/features/payments/idempotency";
import { formatPaiseInr } from "@/features/quotations/money";
import { invoicesApi, type InvoiceDetail } from "../api/invoices-api";
import { CREDIT_KIND_LABELS } from "../labels";
import {
  buildCreditNoteBody,
  creditNoteFormSchema,
  emptyCreditNoteValues,
  type CreditNoteBody,
  type CreditNoteValues,
} from "../forms";
import { invoiceWriteMessage } from "../messages";
import { invoiceKeys } from "../query-keys";
import { InvoiceAlert, InvoiceField } from "../shared/form-parts";

export interface CreditNoteDialogProps {
  invoiceId: string;
  invoiceNumber: string;
  /** The balance as the server returned it (integer paise text). Shown for reference only. */
  balancePaise: string;
  onIssued: (invoice: InvoiceDetail) => void;
  onClose: () => void;
}

/**
 * Issues a credit note against an invoice (FIN-004, D-092): FULL takes the remaining balance (no amount is sent);
 * PARTIAL sends the amount as integer paise text, incl. GST. Mounted only while open, so each opening gets its own
 * idempotency key; a retry of the same body reuses it.
 */
export function CreditNoteDialog({
  invoiceId,
  invoiceNumber,
  balancePaise,
  onIssued,
  onClose,
}: CreditNoteDialogProps) {
  const [today] = useState(() => todayInIst());
  const [keys] = useState(() => createSubmissionKeys());
  const queryClient = useQueryClient();
  const form = useForm<CreditNoteValues>({
    resolver: zodResolver(creditNoteFormSchema(today)),
    defaultValues: emptyCreditNoteValues(today),
  });
  const errors = form.formState.errors;
  const kind = useWatch({ control: form.control, name: "kind" });
  const write = useMutation({
    mutationFn: (body: CreditNoteBody) =>
      invoicesApi.issueCreditNote(invoiceId, { idempotencyKey: keys.keyFor(body), ...body }),
    onSuccess: (invoice) => {
      void queryClient.invalidateQueries({ queryKey: invoiceKeys.all });
      onIssued(invoice);
    },
  });

  const submit = form.handleSubmit((values) => write.mutate(buildCreditNoteBody(values)));

  return (
    <Dialog
      open
      onClose={onClose}
      title="Issue credit note"
      description={`Invoice ${invoiceNumber}. Balance ${formatPaiseInr(balancePaise)}.`}
    >
      <form noValidate onSubmit={submit} className="space-y-4" aria-label="Issue credit note">
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-foreground">Kind</legend>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" value="FULL" {...form.register("kind")} />
            {CREDIT_KIND_LABELS.FULL}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" value="PARTIAL" {...form.register("kind")} />
            {CREDIT_KIND_LABELS.PARTIAL}
          </label>
        </fieldset>
        {kind === "PARTIAL" ? (
          <InvoiceField
            id="credit-amount"
            label="Amount (₹, incl. GST)"
            error={errors.amount?.message}
            hint="At most the balance on the invoice."
          >
            <Input
              id="credit-amount"
              inputMode="decimal"
              autoComplete="off"
              placeholder="e.g. 5,000.00"
              aria-invalid={errors.amount ? true : undefined}
              aria-describedby={errors.amount ? "credit-amount-error" : undefined}
              {...form.register("amount")}
            />
          </InvoiceField>
        ) : null}
        <InvoiceField id="credit-note-date" label="Note date" error={errors.noteDate?.message}>
          <Input
            id="credit-note-date"
            type="date"
            max={today}
            aria-invalid={errors.noteDate ? true : undefined}
            aria-describedby={errors.noteDate ? "credit-note-date-error" : undefined}
            {...form.register("noteDate")}
          />
        </InvoiceField>
        <InvoiceField id="credit-reason" label="Reason" error={errors.reason?.message}>
          <Textarea
            id="credit-reason"
            rows={3}
            aria-invalid={errors.reason ? true : undefined}
            aria-describedby={errors.reason ? "credit-reason-error" : undefined}
            {...form.register("reason")}
          />
        </InvoiceField>
        <InvoiceAlert message={write.isError ? invoiceWriteMessage(write.error) : undefined} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={write.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={write.isPending}>
            {write.isPending ? "Issuing..." : "Issue credit note"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
