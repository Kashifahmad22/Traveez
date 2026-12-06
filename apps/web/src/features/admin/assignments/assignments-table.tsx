import type { ResourceType } from "@ghar/contracts";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format-date";
import { shortId } from "../shared/short-id";
import { type AssignmentRole, ROLE_LABELS, RESOURCE_TYPE_LABELS } from "./assignment-model";

/** One row as the API returns it (assignmentWithNamesSchema). Only these fields are displayed. */
export interface AssignmentRow {
  id: string;
  resourceType: ResourceType;
  resourceId: string;
  role: AssignmentRole;
  assignedAt: string;
  unassignedAt: string | null;
  reason: string | null;
}

export interface AssignmentsTableProps {
  rows: readonly AssignmentRow[];
  /** Cosmetic: whether the viewer may end or transfer this row. */
  canManage: (row: AssignmentRow) => boolean;
  onEnd: (row: AssignmentRow) => void;
  onTransfer: (row: AssignmentRow) => void;
}

/**
 * Assignments for one employee. Ended rows have no actions. The record id is shown shortened, with the
 * full id in a title, because no record directory exists yet to show names.
 */
export function AssignmentsTable({ rows, canManage, onEnd, onTransfer }: AssignmentsTableProps) {
  return (
    <div className="overflow-x-auto rounded-md border border-border bg-surface">
      <table className="w-full min-w-[720px] text-left text-sm">
        <caption className="sr-only">Assignments</caption>
        <thead className="bg-muted text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Record type
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Record
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Role
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Assigned
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Ended
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Reason
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const typeLabel = RESOURCE_TYPE_LABELS[row.resourceType];
            const short = shortId(row.resourceId);
            const active = row.unassignedAt === null;
            return (
              <tr key={row.id} className="border-t border-border align-top">
                <td className="px-3 py-2">{typeLabel}</td>
                <td className="px-3 py-2">
                  <span title={row.resourceId} className="font-mono text-xs">
                    {short}
                  </span>
                </td>
                <td className="px-3 py-2">{ROLE_LABELS[row.role]}</td>
                <td className="px-3 py-2 whitespace-nowrap">{formatDateTime(row.assignedAt)}</td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {row.unassignedAt ? formatDateTime(row.unassignedAt) : "Active"}
                </td>
                <td className="px-3 py-2 text-muted-foreground">{row.reason ?? "—"}</td>
                <td className="px-3 py-2">
                  {active && canManage(row) ? (
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={`End ${typeLabel} ${short} assignment`}
                        onClick={() => onEnd(row)}
                      >
                        End
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={`Transfer ${typeLabel} ${short} assignment`}
                        onClick={() => onTransfer(row)}
                      >
                        Transfer
                      </Button>
                    </div>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
