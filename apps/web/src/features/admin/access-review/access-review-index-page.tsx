import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { EmployeeSummary } from "@ghar/contracts";
import { useState, useId, type FormEvent } from "react";
import { Link } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { adminApi } from "../api/admin-api";
import { OwnerBadge, StatusBadge } from "../employees/employee-badges";
import { adminKeys } from "../query-keys";
import { OwnerGate } from "../shared/owner-gate";

const REVIEW_PAGE_SIZE = 25;

/** Owner-only list of employees with a link to each access review (D-046). */
export function AccessReviewIndexPage() {
  return (
    <OwnerGate>
      <AccessReviewIndex />
    </OwnerGate>
  );
}

function AccessReviewIndex() {
  const searchId = useId();
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const query = { page, pageSize: REVIEW_PAGE_SIZE, ...(search ? { q: search } : {}) };

  const list = useQuery({
    queryKey: adminKeys.employees(query),
    queryFn: ({ signal }) => adminApi.listEmployees(query, signal),
    placeholderData: keepPreviousData,
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSearch(draft.trim());
    setPage(1);
  }

  let body;
  if (list.isPending) {
    body = <LoadingState label="Loading employees" />;
  } else if (list.isError) {
    body = <ApiErrorView error={list.error} onRetry={() => void list.refetch()} />;
  } else if (list.data.items.length === 0) {
    body = (
      <p
        role="status"
        className="rounded-md border border-border bg-surface p-6 text-center text-sm text-muted-foreground"
      >
        No employees match this search.
      </p>
    );
  } else {
    const { items, total } = list.data;
    const totalPages = Math.max(1, Math.ceil(total / REVIEW_PAGE_SIZE));
    body = (
      <div className="space-y-4">
        <ReviewTable employees={items} />
        <nav
          aria-label="Pagination"
          className="flex flex-wrap items-center justify-between gap-3 text-sm"
        >
          <p className="text-muted-foreground">{total} employees</p>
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
    <section className="max-w-6xl space-y-6" aria-labelledby="access-review-heading">
      <div className="space-y-1">
        <h1 id="access-review-heading" className="text-2xl font-semibold text-foreground">
          Access review
        </h1>
        <p className="text-sm text-muted-foreground">
          Owner only. Open an employee to see their effective access, assignments and history.
        </p>
      </div>
      <form
        role="search"
        aria-label="Find employees to review"
        onSubmit={submit}
        className="flex flex-wrap items-end gap-3"
      >
        <div className="space-y-2">
          <Label htmlFor={searchId}>Search</Label>
          <Input
            id={searchId}
            type="search"
            placeholder="Name, email or code"
            autoComplete="off"
            maxLength={100}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            className="sm:w-80"
          />
        </div>
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>
      <div aria-busy={list.isPlaceholderData ? true : undefined}>{body}</div>
    </section>
  );
}

function ReviewTable({ employees }: { employees: readonly EmployeeSummary[] }) {
  return (
    <div className="overflow-x-auto rounded-md border border-border bg-surface">
      <table className="w-full min-w-[640px] text-left text-sm">
        <caption className="sr-only">Employees to review</caption>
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
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {employees.map((employee) => (
            <tr key={employee.id} className="border-t border-border">
              <td className="px-3 py-2">
                <span className="font-medium text-foreground">{employee.name}</span>{" "}
                {employee.isOwner ? <OwnerBadge /> : null}
              </td>
              <td className="px-3 py-2 text-muted-foreground">{employee.email}</td>
              <td className="px-3 py-2">
                <StatusBadge status={employee.status} />
              </td>
              <td className="px-3 py-2 text-right">
                <Button variant="outline" size="sm" asChild>
                  <Link
                    to={`/team/access-review/${employee.id}`}
                    aria-label={`Review access for ${employee.name}`}
                  >
                    Review access
                  </Link>
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
