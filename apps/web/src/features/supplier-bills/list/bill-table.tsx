import { Link } from "react-router";
import type { SupplierBillSummary } from "@ghar/contracts";
import { Badge } from "@/components/ui/badge";
import { formatCalendarDate } from "@/lib/format-date";
import { formatMoney } from "@/features/quotations/money";
import { CATEGORY_LABELS } from "@/features/suppliers/labels";
import { BILL_STATUS_LABELS, BILL_STATUS_TONES } from "../labels";
import { supplierBillPath } from "../paths";

/** Desktop table of bills. Every amount is shown as the server returned it, in the bill's currency. */
export function BillTable({ bills }: { bills: readonly SupplierBillSummary[] }) {
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table aria-label="Supplier bills" className="w-full min-w-[52rem] text-left text-sm">
        <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Supplier
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Bill no
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Bill date
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Due date
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Amount
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Outstanding
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Status
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Overdue
            </th>
          </tr>
        </thead>
        <tbody>
          {bills.map((bill) => (
            <tr key={bill.id} className="border-t border-border align-top">
              <td className="px-3 py-2">
                {bill.supplier.name}
                <span className="block text-xs text-muted-foreground">
                  {CATEGORY_LABELS[bill.supplier.category]}
                </span>
              </td>
              <td className="px-3 py-2">
                <Link
                  to={supplierBillPath(bill.id)}
                  className="font-medium text-accent hover:underline"
                >
                  {bill.billNo}
                </Link>
              </td>
              <td className="px-3 py-2">{formatCalendarDate(bill.billDate)}</td>
              <td className="px-3 py-2">
                {bill.dueDate ? (
                  formatCalendarDate(bill.dueDate)
                ) : (
                  <span className="text-muted-foreground">None</span>
                )}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {formatMoney({ currency: bill.currency, amountMinor: bill.amountMinor })}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">
                {formatMoney({ currency: bill.currency, amountMinor: bill.outstandingMinor })}
              </td>
              <td className="px-3 py-2">
                <Badge tone={BILL_STATUS_TONES[bill.status]}>
                  {BILL_STATUS_LABELS[bill.status]}
                </Badge>
              </td>
              <td className="px-3 py-2">
                {bill.overdue ? (
                  <Badge tone="danger">Overdue</Badge>
                ) : (
                  <span className="text-muted-foreground">No</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
