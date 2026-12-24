import type { BusinessSummary, BusinessSummaryRow } from "@ghar/contracts";
import { formatPaiseInr } from "@/features/quotations/money";
import { formatConversionBps } from "./format";
import { NO_DEPARTMENT_LABEL, TOTAL_LABEL } from "./business-summary-model";

export interface BusinessSummaryTableProps {
  summary: BusinessSummary;
  withMoney: boolean;
}

const HEAD = "px-3 py-2 text-right font-medium";

function moneyCell(wire: string | undefined): string {
  return wire === undefined ? "—" : formatPaiseInr(wire);
}

/** The server's rows and total as they come. The browser never adds rows together. */
export function BusinessSummaryTable({ summary, withMoney }: BusinessSummaryTableProps) {
  return (
    <div className="overflow-x-auto rounded-md border border-border bg-surface">
      <table
        className="w-full min-w-[720px] text-left text-sm"
        aria-labelledby="business-table-heading"
      >
        <thead className="bg-muted text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Department
            </th>
            <th scope="col" className={HEAD}>
              Enquiries
            </th>
            <th scope="col" className={HEAD}>
              Won
            </th>
            <th scope="col" className={HEAD}>
              Conversion
            </th>
            <th scope="col" className={HEAD}>
              Quotations
            </th>
            <th scope="col" className={HEAD}>
              Bookings
            </th>
            <th scope="col" className={HEAD}>
              Cancelled
            </th>
            {withMoney ? (
              <>
                <th scope="col" className={HEAD}>
                  Booked
                </th>
                <th scope="col" className={HEAD}>
                  Collected
                </th>
                <th scope="col" className={HEAD}>
                  Receivable
                </th>
              </>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {summary.rows.map((row) => (
            <SummaryRow
              key={row.department?.departmentId ?? "no-department"}
              row={row}
              label={row.department?.name ?? NO_DEPARTMENT_LABEL}
              withMoney={withMoney}
            />
          ))}
        </tbody>
        <tfoot>
          <SummaryRow row={summary.total} label={TOTAL_LABEL} withMoney={withMoney} isTotal />
        </tfoot>
      </table>
    </div>
  );
}

interface SummaryRowProps {
  row: BusinessSummaryRow;
  label: string;
  withMoney: boolean;
  isTotal?: boolean;
}

function SummaryRow({ row, label, withMoney, isTotal = false }: SummaryRowProps) {
  const rowClass = isTotal
    ? "border-t-2 border-border bg-muted/50 font-semibold text-foreground"
    : "border-t border-border";
  const cell = "px-3 py-2 text-right tabular-nums";
  return (
    <tr className={rowClass} aria-label={isTotal ? TOTAL_LABEL : undefined}>
      {isTotal ? (
        <th scope="row" className="px-3 py-2 text-left font-semibold">
          {label}
        </th>
      ) : (
        <td className="px-3 py-2">{label}</td>
      )}
      <td className={cell}>{row.enquiriesCreated}</td>
      <td className={cell}>{row.enquiriesWon}</td>
      <td className={cell}>{formatConversionBps(row.conversionBps)}</td>
      <td className={cell}>{row.quotationsCreated}</td>
      <td className={cell}>{row.bookingsCreated}</td>
      <td className={cell}>{row.bookingsCancelled}</td>
      {withMoney ? (
        <>
          <td className={cell}>{moneyCell(row.bookedPaise)}</td>
          <td className={cell}>{moneyCell(row.collectedPaise)}</td>
          <td className={cell}>{moneyCell(row.receivablePaise)}</td>
        </>
      ) : null}
    </tr>
  );
}
