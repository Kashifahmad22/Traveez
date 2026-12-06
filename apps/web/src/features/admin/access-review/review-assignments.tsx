import { formatDateTime } from "@/lib/format-date";
import { ROLE_LABELS, RESOURCE_TYPE_LABELS } from "../assignments/assignment-model";
import { shortId } from "../shared/short-id";
import type { AccessReview } from "./review-types";

/** Read-only active assignments from the review. Assignments never grant module access (D-049). */
export function ReviewAssignments({ assignments }: { assignments: AccessReview["assignments"] }) {
  return (
    <section aria-labelledby="review-assignments-heading" className="space-y-3">
      <h2 id="review-assignments-heading" className="text-lg font-semibold text-foreground">
        Assignments
      </h2>
      {assignments.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          No active assignments.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-border bg-surface">
          <table className="w-full min-w-[560px] text-left text-sm">
            <caption className="sr-only">Active assignments</caption>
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
              </tr>
            </thead>
            <tbody>
              {assignments.map((assignment) => (
                <tr key={assignment.id} className="border-t border-border">
                  <td className="px-3 py-2">{RESOURCE_TYPE_LABELS[assignment.resourceType]}</td>
                  <td className="px-3 py-2">
                    <span title={assignment.resourceId} className="font-mono text-xs">
                      {shortId(assignment.resourceId)}
                    </span>
                  </td>
                  <td className="px-3 py-2">{ROLE_LABELS[assignment.role]}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {formatDateTime(assignment.assignedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
