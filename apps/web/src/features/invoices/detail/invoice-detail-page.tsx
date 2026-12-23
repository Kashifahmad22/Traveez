import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { ErrorState } from "@/components/states/error-state";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { formatPaiseInr } from "@/features/quotations/money";
import { formatCalendarDate } from "@/lib/format-date";
import { isApiError } from "@/lib/api/errors";
import { invoicesApi, type CreditNoteView, type InvoiceDetail } from "../api/invoices-api";
import { CREDIT_KIND_LABELS, DRAFT_BANNER_NOTE, ESTIMATE_NOTE } from "../labels";
import { invoiceReadMessage } from "../messages";
import { documentPdfFileName } from "../pdf";
import { INVOICES_PATH } from "../paths";
import { invoiceKeys } from "../query-keys";
import { InvoiceStatusBadge } from "../shared/invoice-status-badge";
import { PdfButton } from "../shared/pdf-button";
import { CreditNoteDialog } from "./credit-note-dialog";
import { LinesTable, PartiesBlock, Section, TaxSummaryTable } from "./invoice-parts";

/** One invoice with its lines, tax, totals and credit notes (FIN-004). Every figure is the API's. */
export function InvoiceDetailPage() {
  const { invoiceId = "" } = useParams();
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [creditOpen, setCreditOpen] = useState(false);
  const query = useQuery({
    queryKey: invoiceKeys.detail(invoiceId),
    queryFn: ({ signal }) => invoicesApi.get(invoiceId, signal),
  });
  const canRetry = !(isApiError(query.error) && query.error.status === 404);
  const invoice = query.data;

  return (
    <section aria-labelledby="invoice-page-heading" className="max-w-5xl space-y-8">
      <Link to={INVOICES_PATH} className="text-sm text-accent hover:underline">
        Back to invoices
      </Link>
      {query.isPending ? <LoadingState label="Loading invoice" /> : null}
      {query.isError ? (
        <ErrorState
          message={invoiceReadMessage(query.error)}
          correlationId={isApiError(query.error) ? query.error.correlationId : undefined}
          {...(canRetry ? { onRetry: () => void query.refetch() } : {})}
        />
      ) : null}
      {invoice ? (
        <>
          <header className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <h1 id="invoice-page-heading" className="text-2xl font-semibold text-foreground">
                Invoice {invoice.number}
              </h1>
              <InvoiceStatusBadge status={invoice.status} draft={invoice.draft} />
            </div>
            {invoice.draft ? (
              <div
                role="note"
                className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-4 text-amber-950"
              >
                <p className="font-semibold">{invoice.documentTitle}</p>
                <p className="text-sm">{DRAFT_BANNER_NOTE}</p>
              </div>
            ) : null}
            {invoice.estimate ? (
              <p className="text-sm text-muted-foreground">{ESTIMATE_NOTE}</p>
            ) : null}
            <p className="text-sm text-muted-foreground">
              Date {formatCalendarDate(invoice.invoiceDate)} · Booking {invoice.booking.number}
            </p>
            <div className="flex flex-wrap gap-3">
              <PdfButton
                label="Download PDF"
                fileName={documentPdfFileName(invoice.number)}
                load={() => invoicesApi.pdfBlob(invoice.id)}
              />
            </div>
          </header>

          {notice ? (
            <p role="status" className="rounded-md bg-muted p-3 text-sm text-foreground">
              {notice}
            </p>
          ) : null}

          <PartiesBlock invoice={invoice} />

          <Section id="lines-heading" title="Invoice lines">
            <LinesTable lines={invoice.lines} />
          </Section>

          <Section id="tax-summary-heading" title="Tax summary">
            <TaxSummaryTable rows={invoice.taxSummary} />
          </Section>

          <Totals invoice={invoice} />

          <CreditNotesSection invoice={invoice} onIssue={() => setCreditOpen(true)} />

          {creditOpen ? (
            <CreditNoteDialog
              invoiceId={invoice.id}
              invoiceNumber={invoice.number}
              balancePaise={invoice.balancePaise}
              onClose={() => setCreditOpen(false)}
              onIssued={() => {
                setCreditOpen(false);
                setNotice("Credit note issued.");
              }}
            />
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function Totals({ invoice }: { invoice: InvoiceDetail }) {
  return (
    <Section id="totals-heading" title="Totals">
      <dl className="grid max-w-md gap-2 text-sm">
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">Taxable</dt>
          <dd>{formatPaiseInr(invoice.totals.taxablePaise)}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">Tax</dt>
          <dd>{formatPaiseInr(invoice.totals.taxPaise)}</dd>
        </div>
        <div className="flex justify-between gap-4 font-medium">
          <dt>Total</dt>
          <dd>{formatPaiseInr(invoice.totals.totalPaise)}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">Credited</dt>
          <dd>{formatPaiseInr(invoice.creditedPaise)}</dd>
        </div>
        <div className="flex justify-between gap-4 font-medium">
          <dt>Balance</dt>
          <dd>{formatPaiseInr(invoice.balancePaise)}</dd>
        </div>
      </dl>
    </Section>
  );
}

function CreditNotesSection({ invoice, onIssue }: { invoice: InvoiceDetail; onIssue: () => void }) {
  const canCredit = invoice.allowedActions.includes("credit_note");
  return (
    <Section id="credit-notes-heading" title="Credit notes">
      {invoice.creditNotes.length === 0 ? (
        <p className="text-sm text-muted-foreground">No credit notes yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table aria-labelledby="credit-notes-heading" className="w-full text-left text-sm">
            <thead className="border-b border-border text-muted-foreground">
              <tr>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Number
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Date
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Kind
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Reason
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">
                  Total (₹)
                </th>
                <th scope="col" className="py-2 font-medium">
                  PDF
                </th>
              </tr>
            </thead>
            <tbody>
              {invoice.creditNotes.map((note) => (
                <CreditNoteRow key={note.id} note={note} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {canCredit ? (
        <div>
          <Button type="button" onClick={onIssue}>
            Issue credit note
          </Button>
        </div>
      ) : null}
    </Section>
  );
}

function CreditNoteRow({ note }: { note: CreditNoteView }) {
  return (
    <tr className="border-b border-border align-top">
      <td className="py-2 pr-3 font-medium">{note.number}</td>
      <td className="py-2 pr-3">{formatCalendarDate(note.noteDate)}</td>
      <td className="py-2 pr-3">{CREDIT_KIND_LABELS[note.kind]}</td>
      <td className="py-2 pr-3">{note.reason}</td>
      <td className="py-2 pr-3 text-right">{formatPaiseInr(note.totals.totalPaise)}</td>
      <td className="py-2">
        <PdfButton
          label="Download PDF"
          fileName={documentPdfFileName(note.number)}
          load={() => invoicesApi.creditNotePdfBlob(note.id)}
        />
      </td>
    </tr>
  );
}
