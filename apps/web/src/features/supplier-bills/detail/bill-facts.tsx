import type { ReactNode } from "react";
import { Link } from "react-router";
import type { SupplierBillDetail } from "@ghar/contracts";
import { Badge } from "@/components/ui/badge";
import { formatCalendarDate, formatDateTime } from "@/lib/format-date";
import { formatMoney, formatPaiseInr } from "@/features/quotations/money";
import { CATEGORY_LABELS } from "@/features/suppliers/labels";
import { bookingPath } from "@/features/bookings/paths";
import { BILL_STATUS_LABELS, BILL_STATUS_TONES } from "../labels";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-sm text-foreground">{children}</dd>
    </div>
  );
}

const NONE = <span className="text-muted-foreground">None</span>;

/** The bill's facts exactly as the server returned them. Totals, settled and outstanding are never computed here. */
export function BillFacts({ bill }: { bill: SupplierBillDetail }) {
  const isInr = bill.currency === "INR";
  return (
    <dl className="grid gap-4 rounded-md border border-border bg-surface p-4 sm:grid-cols-2 lg:grid-cols-3">
      <Fact label="Supplier">
        {bill.supplier.name}{" "}
        <span className="text-muted-foreground">({CATEGORY_LABELS[bill.supplier.category]})</span>
      </Fact>
      <Fact label="Status">
        <Badge tone={BILL_STATUS_TONES[bill.status]}>{BILL_STATUS_LABELS[bill.status]}</Badge>{" "}
        {bill.overdue ? <Badge tone="danger">Overdue</Badge> : null}
      </Fact>
      <Fact label="Bill date">{formatCalendarDate(bill.billDate)}</Fact>
      <Fact label="Due date">{bill.dueDate ? formatCalendarDate(bill.dueDate) : NONE}</Fact>
      <Fact label="Currency">{bill.currency}</Fact>
      <Fact label="Amount">
        {formatMoney({ currency: bill.currency, amountMinor: bill.amountMinor })}
      </Fact>
      {isInr ? (
        <>
          <Fact label="GST included">
            {bill.gstMinor === null ? NONE : formatPaiseInr(bill.gstMinor)}
          </Fact>
          <Fact label="ITC claimable">{bill.itcEligible ? "Yes" : "No"}</Fact>
        </>
      ) : null}
      <Fact label="Settled">
        {formatMoney({ currency: bill.currency, amountMinor: bill.settledMinor })}
      </Fact>
      <Fact label="Outstanding">
        {formatMoney({ currency: bill.currency, amountMinor: bill.outstandingMinor })}
      </Fact>
      <Fact label="Booking">
        {bill.booking ? (
          <Link
            to={bookingPath(bill.booking.bookingId)}
            className="font-medium text-accent hover:underline"
          >
            {bill.booking.number}
          </Link>
        ) : (
          NONE
        )}
      </Fact>
      <Fact label="Service line">
        {bill.bookingService ? (
          <>
            Line {bill.bookingService.lineNo}: {bill.bookingService.description}
          </>
        ) : (
          NONE
        )}
      </Fact>
      <Fact label="Recorded by">
        {bill.createdBy.name}, {formatDateTime(bill.createdAt)}
      </Fact>
      <Fact label="Notes">{bill.notes ?? NONE}</Fact>
      {bill.status === "CANCELLED" ? (
        <Fact label="Cancellation reason">{bill.cancellationReason ?? NONE}</Fact>
      ) : null}
    </dl>
  );
}
