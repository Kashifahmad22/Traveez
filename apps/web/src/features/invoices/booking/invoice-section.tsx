import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { formatPaiseInr } from "@/features/quotations/money";
import { isApiError } from "@/lib/api/errors";
import { formatCalendarDate } from "@/lib/format-date";
import { invoicesApi, type InvoiceSummary } from "../api/invoices-api";
import { documentPdfFileName } from "../pdf";
import { invoicePath } from "../paths";
import { canIssueInvoice } from "../permissions";
import { invoiceKeys } from "../query-keys";
import { InvoiceStatusBadge } from "../shared/invoice-status-badge";
import { PdfButton } from "../shared/pdf-button";
import { IssueInvoiceDialog } from "./issue-invoice-dialog";

const FIRST_PAGE = 1;

/**
 * The Invoice section of a booking (FIN-004, D-092). The parent renders it only with finance.view and
 * sensitive.customer_payments. Every figure is the API's; nothing here adds, subtracts or taxes an amount. The newest
 * invoice is shown; a new draft can be issued when there is none or the newest is fully credited.
 */
export function InvoiceSection({
  bookingId,
  bookingNumber,
}: {
  bookingId: string;
  bookingNumber: string;
}) {
  const user = useAuthenticatedUser();
  const [issuing, setIssuing] = useState(false);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const query = useQuery({
    queryKey: invoiceKeys.list({ bookingId, page: FIRST_PAGE }),
    queryFn: ({ signal }) => invoicesApi.list({ page: FIRST_PAGE, bookingId }, signal),
  });
  const refused = isApiError(query.error) && query.error.status === 403;
  const latest: InvoiceSummary | undefined = query.data?.items[0];
  const canIssue = canIssueInvoice(user) && (latest === undefined || latest.status === "CREDITED");

  return (
    <section aria-labelledby="invoice-heading" className="space-y-4">
      <h2 id="invoice-heading" className="text-lg font-semibold text-foreground">
        Invoice
      </h2>
      {query.isPending && !refused ? <LoadingState label="Loading invoice" /> : null}
      {refused ? (
        <p className="text-sm text-muted-foreground">
          You do not have permission to see invoices on this booking.
        </p>
      ) : null}
      {query.isError && !refused ? (
        <ApiErrorView error={query.error} onRetry={() => void query.refetch()} />
      ) : null}
      {notice ? (
        <p role="status" className="rounded-md bg-muted p-3 text-sm text-foreground">
          {notice}
        </p>
      ) : null}
      {latest ? <InvoiceFacts invoice={latest} /> : null}
      {query.data && !latest ? (
        <p className="text-sm text-muted-foreground">No invoice yet.</p>
      ) : null}
      {query.data && canIssue ? (
        <div>
          <Button type="button" onClick={() => setIssuing(true)}>
            Issue draft invoice
          </Button>
        </div>
      ) : null}
      {issuing ? (
        <IssueInvoiceDialog
          bookingId={bookingId}
          bookingNumber={bookingNumber}
          onClose={() => setIssuing(false)}
          onIssued={() => {
            setIssuing(false);
            setNotice("Draft invoice issued.");
          }}
        />
      ) : null}
    </section>
  );
}

function InvoiceFacts({ invoice }: { invoice: InvoiceSummary }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
      <div>
        <dt className="text-muted-foreground">Number</dt>
        <dd className="font-medium">{invoice.number}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">Date</dt>
        <dd>{formatCalendarDate(invoice.invoiceDate)}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">Status</dt>
        <dd>
          <InvoiceStatusBadge status={invoice.status} draft={invoice.draft} />
        </dd>
      </div>
      <div>
        <dt className="text-muted-foreground">Total</dt>
        <dd>{formatPaiseInr(invoice.totals.totalPaise)}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">Balance</dt>
        <dd>{formatPaiseInr(invoice.balancePaise)}</dd>
      </div>
      <div className="flex flex-wrap items-start gap-3">
        <Link to={invoicePath(invoice.id)} className="text-accent hover:underline">
          View invoice
        </Link>
        <PdfButton
          label="Download PDF"
          fileName={documentPdfFileName(invoice.number)}
          load={() => invoicesApi.pdfBlob(invoice.id)}
        />
      </div>
    </dl>
  );
}
