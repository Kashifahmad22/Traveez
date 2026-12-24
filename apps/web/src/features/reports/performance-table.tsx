import { Link } from "react-router";
import type { EmployeePerformance } from "@ghar/contracts";
import { formatPaiseInr } from "@/features/quotations/money";
import { formatConversionBps } from "./format";
import { PERFORMANCE_PATH } from "./paths";
import { toQueryString } from "@/features/customers/api/customers-api";
import type { Period } from "./period";

export interface PerformanceTableProps {
  rows: readonly EmployeePerformance[];
  period: Period;
  withRevenue: boolean;
}

/** Shows the server's figures as they come. No totals row: the browser never adds rows together. */
export function PerformanceTable({ rows, period, withRevenue }: PerformanceTableProps) {
  const periodQuery = toQueryString({ from: period.from, to: period.to });
  return (
    <div className="overflow-x-auto rounded-md border border-border bg-surface">
      <table
        className="w-full min-w-[960px] text-left text-sm"
        aria-labelledby="performance-table-heading"
      >
        <thead className="bg-muted text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Employee
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Enquiries
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Won
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Lost
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Open
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Conversion
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Follow-ups done
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Overdue follow-ups
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Quotations
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Converted
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Bookings
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Cancelled
            </th>
            {withRevenue ? (
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Revenue
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.employee.employeeId} className="border-t border-border">
              <td className="px-3 py-2">
                <Link
                  to={`${PERFORMANCE_PATH}/${encodeURIComponent(row.employee.employeeId)}${periodQuery}`}
                  className="font-medium text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {row.employee.name}
                </Link>
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{row.enquiries.created}</td>
              <td className="px-3 py-2 text-right tabular-nums">{row.enquiries.won}</td>
              <td className="px-3 py-2 text-right tabular-nums">{row.enquiries.lost}</td>
              <td className="px-3 py-2 text-right tabular-nums">{row.enquiries.open}</td>
              <td className="px-3 py-2 text-right tabular-nums">
                {formatConversionBps(row.conversionBps)}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{row.followUps.completed}</td>
              <td className="px-3 py-2 text-right tabular-nums">{row.followUps.overdueOpen}</td>
              <td className="px-3 py-2 text-right tabular-nums">{row.quotations.created}</td>
              <td className="px-3 py-2 text-right tabular-nums">{row.quotations.converted}</td>
              <td className="px-3 py-2 text-right tabular-nums">{row.bookings.created}</td>
              <td className="px-3 py-2 text-right tabular-nums">{row.bookings.cancelled}</td>
              {withRevenue ? (
                <td className="px-3 py-2 text-right tabular-nums">
                  {row.revenuePaise === undefined ? "—" : formatPaiseInr(row.revenuePaise)}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
