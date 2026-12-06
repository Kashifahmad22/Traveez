import { useQuery } from "@tanstack/react-query";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { formatDateTime } from "@/lib/format-date";
import { adminApi } from "../api/admin-api";
import { adminKeys } from "../query-keys";

const ACTION_LABELS = {
  ADDED: "Added to department",
  REMOVED: "Removed from department",
  PRIMARY_CHANGED: "Primary department changed",
} as const;

/** The history exactly as the server recorded it (audit log). Nothing is inferred on the client. */
export function MembershipHistory({ employeeId }: { employeeId: string }) {
  const history = useQuery({
    queryKey: adminKeys.membershipHistory(employeeId),
    queryFn: ({ signal }) => adminApi.membershipHistory(employeeId, signal),
  });

  let body;
  if (history.isPending) {
    body = <LoadingState label="Loading department history" />;
  } else if (history.isError) {
    body = <ApiErrorView error={history.error} onRetry={() => void history.refetch()} />;
  } else if (history.data.length === 0) {
    body = (
      <p role="status" className="text-sm text-muted-foreground">
        No department changes recorded.
      </p>
    );
  } else {
    body = (
      <div className="overflow-x-auto rounded-md border border-border bg-surface">
        <table className="w-full min-w-[560px] text-left text-sm">
          <caption className="sr-only">Department history</caption>
          <thead className="bg-muted text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                When
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Change
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Department
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Reason
              </th>
            </tr>
          </thead>
          <tbody>
            {history.data.map((entry, index) => (
              <tr
                key={`${entry.at}-${entry.departmentId}-${index}`}
                className="border-t border-border"
              >
                <td className="px-3 py-2 whitespace-nowrap">{formatDateTime(entry.at)}</td>
                <td className="px-3 py-2">{ACTION_LABELS[entry.action]}</td>
                <td className="px-3 py-2">{entry.departmentName ?? "Deleted department"}</td>
                <td className="px-3 py-2 text-muted-foreground">{entry.reason ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <section aria-labelledby="membership-history-heading" className="space-y-3">
      <h3 id="membership-history-heading" className="text-base font-semibold text-foreground">
        Department history
      </h3>
      {body}
    </section>
  );
}
