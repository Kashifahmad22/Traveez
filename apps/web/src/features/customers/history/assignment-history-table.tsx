import type { AssignmentHistoryItem } from "@ghar/contracts";
import { formatDateTime } from "@/lib/format-date";
import { changedByLabel, periodLabel } from "./history-labels";

const HEADERS = ["Period", "Employee", "From", "To", "Changed by", "Reason"] as const;

/**
 * Ownership and shared-access periods, newest first, exactly as the server orders them. Current periods
 * (no end) read "Current". Desktop is a table; on narrow screens the table scrolls sideways.
 */
export function AssignmentHistoryTable({ items }: { items: readonly AssignmentHistoryItem[] }) {
  return (
    <div className="overflow-x-auto rounded-md border border-border bg-surface">
      <table className="w-full min-w-[720px] text-left text-sm">
        <caption className="sr-only">Assignment history</caption>
        <thead className="bg-muted text-muted-foreground">
          <tr>
            {HEADERS.map((header) => (
              <th key={header} scope="col" className="px-3 py-2 font-medium">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr
              key={`${item.kind}-${item.role ?? "owner"}-${item.from}-${item.employee.employeeId}`}
              className="border-t border-border align-top"
            >
              <td className="px-3 py-2">{periodLabel(item)}</td>
              <td className="px-3 py-2">{item.employee.name}</td>
              <td className="px-3 py-2 whitespace-nowrap">
                <time dateTime={item.from}>{formatDateTime(item.from)}</time>
              </td>
              <td className="px-3 py-2 whitespace-nowrap">
                {item.to ? <time dateTime={item.to}>{formatDateTime(item.to)}</time> : "Current"}
              </td>
              <td className="px-3 py-2">{changedByLabel(item)}</td>
              <td className="px-3 py-2">{item.reason ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
