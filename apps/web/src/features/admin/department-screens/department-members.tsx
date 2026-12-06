import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useState } from "react";
import { adminApi } from "../api/admin-api";
import { StatusBadge } from "../employees/employee-badges";
import { adminKeys } from "../query-keys";

export const MEMBER_PAGE_SIZE = 25;

/**
 * Paginated members. The API counts only members inside the caller's employees.view scope, so the
 * total is described as "members you can see".
 */
export function DepartmentMembers({ departmentId }: { departmentId: string }) {
  const [page, setPage] = useState(1);
  const members = useQuery({
    queryKey: adminKeys.departmentMembers(departmentId, page),
    queryFn: ({ signal }) =>
      adminApi.listDepartmentMembers(departmentId, { page, pageSize: MEMBER_PAGE_SIZE }, signal),
    placeholderData: keepPreviousData,
  });

  let body;
  if (members.isPending) {
    body = <LoadingState label="Loading members" />;
  } else if (members.isError) {
    body = <ApiErrorView error={members.error} onRetry={() => void members.refetch()} />;
  } else if (members.data.items.length === 0) {
    body = (
      <p
        role="status"
        className="rounded-md border border-border bg-surface p-6 text-center text-sm text-muted-foreground"
      >
        No members you can see in this department.
      </p>
    );
  } else {
    const { items, total } = members.data;
    const totalPages = Math.max(1, Math.ceil(total / MEMBER_PAGE_SIZE));
    const first = (page - 1) * MEMBER_PAGE_SIZE + 1;
    const last = (page - 1) * MEMBER_PAGE_SIZE + items.length;
    body = (
      <div className="space-y-3">
        <div className="overflow-x-auto rounded-md border border-border bg-surface">
          <table className="w-full min-w-[560px] text-left text-sm">
            <caption className="sr-only">Members of this department</caption>
            <thead className="bg-muted text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Name
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Email
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Status
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Membership
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((member) => (
                <tr key={member.employeeId} className="border-t border-border">
                  <td className="px-3 py-2">
                    <Link
                      to={`/team/employees/${member.employeeId}`}
                      className="font-medium text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      {member.name}
                    </Link>
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{member.email}</td>
                  <td className="px-3 py-2">
                    <StatusBadge status={member.status} />
                  </td>
                  <td className="px-3 py-2">
                    {member.isPrimary ? <Badge tone="info">Primary</Badge> : "Additional"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <nav
          aria-label="Members pagination"
          className="flex flex-wrap items-center justify-between gap-3 text-sm"
        >
          <p className="text-muted-foreground">
            Showing members you can see: {first}–{last} of {total}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              Previous
            </Button>
            <span>
              Page {page} of {totalPages}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage(page + 1)}
            >
              Next
            </Button>
          </div>
        </nav>
      </div>
    );
  }

  return (
    <section aria-labelledby="members-heading" className="space-y-3">
      <h2 id="members-heading" className="text-lg font-semibold text-foreground">
        Members
      </h2>
      {body}
    </section>
  );
}
