import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { hasPermission, permissionKey, USER_STATUSES } from "@ghar/contracts";
import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { useMediaQuery } from "@/lib/use-media-query";
import { adminApi } from "../api/admin-api";
import { useDepartments } from "../departments";
import { adminKeys } from "../query-keys";
import { EmployeeCards } from "./employee-cards";
import { EmployeeTable } from "./employee-table";
import { STATUS_LABELS } from "./employee-badges";
import {
  EMPLOYEE_PAGE_SIZE,
  hasActiveFilters,
  parseEmployeeFilters,
  SEARCH_DEBOUNCE_MS,
  toListQuery,
  withFilters,
} from "./employee-filters";
import { InviteEmployeeForm } from "./invite-employee-form";

export function EmployeeListPage() {
  const user = useAuthenticatedUser();
  const [params, setParams] = useSearchParams();
  const filters = parseEmployeeFilters(params);
  const query = toListQuery(filters);
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const departments = useDepartments();
  const [searchText, setSearchText] = useState(filters.q);
  const [inviteOpen, setInviteOpen] = useState(false);
  const canInvite = hasPermission(user, permissionKey("employees", "create"));

  const list = useQuery({
    queryKey: adminKeys.employees(query),
    queryFn: ({ signal }) => adminApi.listEmployees(query, signal),
    placeholderData: keepPreviousData,
  });

  // Debounced search: the URL changes only after the user pauses typing.
  useEffect(() => {
    const next = searchText.trim();
    if (next === filters.q) return undefined;
    const timer = window.setTimeout(() => {
      setParams((prev) => withFilters(prev, { q: next || undefined, page: undefined }), {
        replace: true,
      });
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchText, filters.q, setParams]);

  // When the URL's search changes outside this box (back button), the box follows it.
  const [syncedQ, setSyncedQ] = useState(filters.q);
  if (filters.q !== syncedQ) {
    setSyncedQ(filters.q);
    setSearchText(filters.q);
  }

  function setPage(page: number) {
    setParams((prev) => withFilters(prev, { page: String(page) }));
  }

  function clearFilters() {
    setSearchText("");
    setParams(() => new URLSearchParams());
  }

  let content: ReactNode;
  if (list.isError) {
    content = <ApiErrorView error={list.error} onRetry={() => void list.refetch()} />;
  } else if (list.isPending) {
    content = <LoadingState label="Loading employees" />;
  } else {
    const { items, total, page } = list.data;
    const totalPages = Math.max(1, Math.ceil(total / EMPLOYEE_PAGE_SIZE));
    const first = items.length === 0 ? 0 : (page - 1) * EMPLOYEE_PAGE_SIZE + 1;
    const last = (page - 1) * EMPLOYEE_PAGE_SIZE + items.length;
    content = (
      <div className="space-y-4">
        {items.length === 0 ? (
          <p
            role="status"
            className="rounded-md border border-border bg-surface p-6 text-center text-sm text-muted-foreground"
          >
            No employees match these filters.
          </p>
        ) : isDesktop ? (
          <EmployeeTable employees={items} />
        ) : (
          <EmployeeCards employees={items} />
        )}
        <nav
          aria-label="Pagination"
          className="flex flex-wrap items-center justify-between gap-3 text-sm"
        >
          <p className="text-muted-foreground">
            {total === 0 ? "No results" : `Showing ${first}–${last} of ${total}`}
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
    <section className="max-w-6xl space-y-6" aria-labelledby="employees-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 id="employees-heading" className="text-2xl font-semibold text-foreground">
          Employees
        </h1>
        {canInvite ? <Button onClick={() => setInviteOpen(true)}>Invite employee</Button> : null}
      </div>

      <form
        role="search"
        aria-label="Filter employees"
        onSubmit={(event) => event.preventDefault()}
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="space-y-2 lg:col-span-2">
          <Label htmlFor="employee-search">Search</Label>
          <Input
            id="employee-search"
            type="search"
            placeholder="Name, email or code"
            autoComplete="off"
            maxLength={100}
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="employee-status">Status</Label>
          <Select
            id="employee-status"
            value={filters.status ?? ""}
            onChange={(event) =>
              setParams((prev) =>
                withFilters(prev, { status: event.target.value || undefined, page: undefined }),
              )
            }
          >
            <option value="">All statuses</option>
            {USER_STATUSES.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="employee-department">Department</Label>
          <Select
            id="employee-department"
            value={filters.departmentId ?? ""}
            onChange={(event) =>
              setParams((prev) =>
                withFilters(prev, {
                  departmentId: event.target.value || undefined,
                  page: undefined,
                }),
              )
            }
          >
            <option value="">All departments</option>
            {(departments.data ?? []).map((department) => (
              <option key={department.id} value={department.id}>
                {department.name}
              </option>
            ))}
          </Select>
        </div>
      </form>
      {hasActiveFilters(filters) ? (
        <div>
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            Clear filters
          </Button>
        </div>
      ) : null}

      <div
        aria-busy={list.isPlaceholderData ? true : undefined}
        className={list.isPlaceholderData ? "opacity-60" : undefined}
      >
        {content}
      </div>

      {inviteOpen ? <InviteEmployeeForm onClose={() => setInviteOpen(false)} /> : null}
    </section>
  );
}
