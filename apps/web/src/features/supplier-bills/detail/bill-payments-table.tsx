import type { SupplierBillDetail, SupplierPayment } from "@ghar/contracts";
import { Button } from "@/components/ui/button";
import { formatCalendarDate, formatDateTime } from "@/lib/format-date";
import { formatMoney, formatPaiseInr } from "@/features/quotations/money";
import { PAYMENT_METHOD_LABELS } from "@/features/payments/labels";

/**
 * Payments, oldest first, as the server returned them. Amounts are in the bill's currency; INR paid is in rupees.
 * A reversed payment keeps its row and shows its reversal; only a payment with canReverse offers "Reverse".
 */
export function BillPaymentsTable({
  bill,
  onReverse,
}: {
  bill: SupplierBillDetail;
  onReverse: (payment: SupplierPayment) => void;
}) {
  if (bill.payments.length === 0) {
    return <p className="text-sm text-muted-foreground">No payments recorded on this bill yet.</p>;
  }
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table aria-label="Payments" className="w-full min-w-[60rem] text-left text-sm">
        <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Amount
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              TDS
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              INR paid
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Paid on
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Method
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Reference
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Recorded by
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Reversal
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {bill.payments.map((payment) => (
            <tr key={payment.id} className="border-t border-border align-top">
              <td className="px-3 py-2 tabular-nums">
                {formatMoney({ currency: bill.currency, amountMinor: payment.amountMinor })}
              </td>
              <td className="px-3 py-2 tabular-nums">
                {formatMoney({ currency: bill.currency, amountMinor: payment.tdsMinor })}
              </td>
              <td className="px-3 py-2 tabular-nums">
                {payment.inrPaise === null ? "—" : formatPaiseInr(payment.inrPaise)}
              </td>
              <td className="px-3 py-2">{formatCalendarDate(payment.paidOn)}</td>
              <td className="px-3 py-2">{PAYMENT_METHOD_LABELS[payment.method]}</td>
              <td className="px-3 py-2">{payment.reference}</td>
              <td className="px-3 py-2">
                {payment.recordedBy.name}
                <span className="block text-xs text-muted-foreground">
                  {formatDateTime(payment.recordedAt)}
                </span>
              </td>
              <td className="px-3 py-2">
                {payment.reversal ? (
                  <span>
                    Reversed {formatDateTime(payment.reversal.reversedAt)} by{" "}
                    {payment.reversal.reversedBy.name}: {payment.reversal.reason}
                  </span>
                ) : (
                  <span className="text-muted-foreground">Not reversed</span>
                )}
              </td>
              <td className="px-3 py-2">
                {payment.canReverse ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onReverse(payment)}
                  >
                    Reverse
                  </Button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
