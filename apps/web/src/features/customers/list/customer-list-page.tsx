import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CUSTOMER_LIFECYCLES, CUSTOMER_TYPES, hasPermission, permissionKey } from "@ghar/contracts";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { useMediaQuery } from "@/lib/use-media-query";
import { customersApi } from "../api/customers-api";
import { customerKeys } from "../query-keys";
import { LIFECYCLE_LABELS, SORT_LABELS, TYPE_LABELS } from "../labels";
import { ExportCsvButton } from "../exports/export-csv-button";
import { CustomerCards, CustomerTable } from "./customer-results";
import {
  CUSTOMER_PAGE_SIZE,
  CUSTOMER_SEARCH_DEBOUNCE_MS,
  hasActiveCustomerFilters,
  parseCustomerFilters,
  toCustomerExportQuery,
  toCustomerListQuery,
  withCustomerFilters,
} from "./customer-filters";

const SORT_OPTIONS = [
  "-updatedAt",
  "-createdAt",
  "createdAt",
  "displayName",
  "-displayName",
  "updatedAt",
] as const;

/** Customers the caller can see (scoped by the API). The total is the server's count, never recomputed. */
export function CustomerListPage() {
  const user = useAuthenticatedUser();
  const [params, setParams] = useSearchParams();
  const filters = parseCustomerFilters(params);
  const query = toCustomerListQuery(filters);
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const canCreate = hasPermission(user, permissionKey("customers", "create"));
  const canExport = hasPermission(user, permissionKey("customers", "export"));
  const [searchText, setSearchText] = useState(filters.q);

  const list = useQuery({
    queryKey: customerKeys.list(query),
    queryFn: ({ signal }) => customersApi.list(query, signal),
    placeholderData: keepPreviousData,
  });

  // Debounced search: the URL changes only after the user pauses typing.
  useEffect(() => {
    const next = searchText.trim();
    if (next === filters.q) return undefined;
    const timer = window.setTimeout(() => {
      setParams((prev) => withCustomerFilters(prev, { q: next || undefined, page: undefined }), {
        replace: true,
      });
    }, CUSTOMER_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchText, filters.q, setParams]);

  // When the URL's search changes outside this box (back button), the box follows it.
  const [syncedQ, setSyncedQ] = useState(filters.q);
  if (filters.q !== syncedQ) {
    setSyncedQ(filters.q);
    setSearchText(filters.q);
  }

  function update(patch: Parameters<typeof withCustomerFilters>[1]) {
    setParams((prev) => withCustomerFilters(prev, { page: undefined, ...patch }));
  }

  let content: ReactNode;
  if (list.isError) {
    content = <ApiErrorView error={list.error} onRetry={() => void list.refetch()} />;
  } else if (list.isPending) {
    content = <LoadingState label="Loading customers" />;
  } else {
    const { items, total, page } = list.data;
    const totalPages = Math.max(1, Math.ceil(total / CUSTOMER_PAGE_SIZE));
    const first = items.length === 0 ? 0 : (page - 1) * CUSTOMER_PAGE_SIZE + 1;
    const last = (page - 1) * CUSTOMER_PAGE_SIZE + items.length;
    content = (
      <div className="space-y-4">
        {items.length === 0 ? (
          <p
            role="status"
            className="rounded-md border border-border bg-surface p-6 text-center text-sm text-muted-foreground"
          >
            {hasActiveCustomerFilters(filters)
              ? "No customers match these filters."
              : "No customers yet."}
          </p>
        ) : isDesktop ? (
          <CustomerTable customers={items} />
        ) : (
          <CustomerCards customers={items} />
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
              onClick={() => update({ page: String(page - 1) })}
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
              onClick={() => update({ page: String(page + 1) })}
            >
              Next
            </Button>
          </div>
        </nav>
      </div>
    );
  }

  return (
    <section className="max-w-6xl space-y-6" aria-labelledby="customers-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 id="customers-heading" className="text-2xl font-semibold text-foreground">
          Customers
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          {canExport ? (
            <ExportCsvButton run={() => customersApi.exportCsv(toCustomerExportQuery(filters))} />
          ) : null}
          {canCreate ? (
            <Button asChild>
              <Link to="/sales/customers/new">New customer</Link>
            </Button>
          ) : null}
        </div>
      </div>

      <form
        role="search"
        aria-label="Filter customers"
        onSubmit={(event) => event.preventDefault()}
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="space-y-2 lg:col-span-2">
          <Label htmlFor="customer-search">Search</Label>
          <Input
            id="customer-search"
            type="search"
            placeholder="Name, email or phone"
            autoComplete="off"
            maxLength={100}
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="customer-type">Type</Label>
          <Select
            id="customer-type"
            value={filters.type ?? ""}
            onChange={(event) => update({ type: event.target.value || undefined })}
          >
            <option value="">All types</option>
            {CUSTOMER_TYPES.map((type) => (
              <option key={type} value={type}>
                {TYPE_LABELS[type]}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="customer-lifecycle">Lifecycle</Label>
          <Select
            id="customer-lifecycle"
            value={filters.lifecycle ?? ""}
            onChange={(event) => update({ lifecycle: event.target.value || undefined })}
          >
            <option value="">All stages</option>
            {CUSTOMER_LIFECYCLES.map((stage) => (
              <option key={stage} value={stage}>
                {LIFECYCLE_LABELS[stage]}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="customer-sort">Sort by</Label>
          <Select
            id="customer-sort"
            value={filters.sort}
            onChange={(event) => update({ sort: event.target.value })}
          >
            {SORT_OPTIONS.map((sort) => (
              <option key={sort} value={sort}>
                {SORT_LABELS[sort]}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex items-end">
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 accent-accent focus-visible:outline-2 focus-visible:outline-ring"
              checked={filters.includeArchived}
              onChange={(event) => update({ archived: event.target.checked ? "1" : undefined })}
            />
            Include archived
          </label>
        </div>
      </form>
      {hasActiveCustomerFilters(filters) ? (
        <div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearchText("");
              setParams(() => new URLSearchParams());
            }}
          >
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
    </section>
  );
}
