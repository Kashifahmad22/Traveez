import { Link } from "react-router";
import { formatPaiseInr } from "@/features/quotations/money";
import { formatCalendarDate } from "@/lib/format-date";
import type { InvoiceSummary } from "../api/invoices-api";
import { invoicePath } from "../paths";
import { InvoiceStatusBadge } from "../shared/invoice-status-badge";

/** The invoice rows. Numbers, totals and balances are the server's strings, shown with the shared formatter. */
export function InvoiceTable({ invoices }: { invoices: InvoiceSummary[] }) {
  return (
    <div className="overflow-x-auto">
      <table aria-label="Invoices" className="w-full text-left text-sm">
        <thead className="border-b border-border text-muted-foreground">
          <tr>
            <th scope="col" className="py-2 pr-3 font-medium">
              Number
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Date
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Booking
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Customer
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">
              Total (₹)
            </th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">
              Balance (₹)
            </th>
            <th scope="col" className="py-2 font-medium">
              Status
            </th>
          </tr>
        </thead>
        <tbody>
          {invoices.map((invoice) => (
            <tr key={invoice.id} className="border-b border-border">
              <td className="py-2 pr-3">
                <Link
                  to={invoicePath(invoice.id)}
                  className="font-medium text-accent hover:underline"
                >
                  {invoice.number}
                </Link>
              </td>
              <td className="py-2 pr-3">{formatCalendarDate(invoice.invoiceDate)}</td>
              <td className="py-2 pr-3">{invoice.booking.number}</td>
              <td className="py-2 pr-3">{invoice.buyer.name}</td>
              <td className="py-2 pr-3 text-right">{formatPaiseInr(invoice.totals.totalPaise)}</td>
              <td className="py-2 pr-3 text-right">{formatPaiseInr(invoice.balancePaise)}</td>
              <td className="py-2">
                <InvoiceStatusBadge status={invoice.status} draft={invoice.draft} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
