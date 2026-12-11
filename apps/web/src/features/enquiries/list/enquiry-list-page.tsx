import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  ENQUIRY_PRIORITIES,
  ENQUIRY_SORTS,
  ENQUIRY_STAGE_KEYS,
  ENQUIRY_STATUSES,
  hasPermission,
  permissionKey,
} from "@ghar/contracts";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { formatCalendarDate } from "@/lib/format-date";
import { useMediaQuery } from "@/lib/use-media-query";
import { ExportCsvButton } from "@/features/customers/exports/export-csv-button";
import { enquiriesApi } from "../api/enquiries-api";
import { enquiryKeys } from "../query-keys";
import { PRIORITY_LABELS, SORT_LABELS, STAGE_LABELS, STATUS_LABELS } from "../labels";
import { EnquiryCards, EnquiryTable } from "./enquiry-results";
import {
  DEFAULT_ENQUIRY_SORT,
  ENQUIRY_SEARCH_DEBOUNCE_MS,
  hasActiveEnquiryFilters,
  parseEnquiryFilters,
  toEnquiryExportQuery,
  toEnquiryListQuery,
  withEnquiryFilters,
  type EnquiryFilterPatch,
} from "./enquiry-filters";
import { ENQUIRY_PAGE_SIZE } from "../api/enquiries-api";

/** Enquiries the caller can see (scoped by the API). The total is the server's count, never recomputed. */
export function EnquiryListPage() {
  const user = useAuthenticatedUser();
  const [params, setParams] = useSearchParams();
  const filters = parseEnquiryFilters(params);
  const query = toEnquiryListQuery(filters);
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const canCreate = hasPermission(user, permissionKey("enquiries", "create"));
  const canExport = hasPermission(user, permissionKey("enquiries", "export"));
  const [searchText, setSearchText] = useState(filters.q);

  const list = useQuery({
    queryKey: enquiryKeys.list(query),
    queryFn: ({ signal }) => enquiriesApi.list(query, signal),
    placeholderData: keepPreviousData,
  });

  // Debounced search: the URL changes only after the user pauses typing.
  useEffect(() => {
    const next = searchText.trim();
    if (next === filters.q) return undefined;
    const timer = window.setTimeout(() => {
      setParams((prev) => withEnquiryFilters(prev, { q: next || undefined, page: undefined }), {
        replace: true,
      });
    }, ENQUIRY_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchText, filters.q, setParams]);

  // When the URL's search changes outside this box (back button), the box follows it.
  const [syncedQ, setSyncedQ] = useState(filters.q);
  if (filters.q !== syncedQ) {
    setSyncedQ(filters.q);
    setSearchText(filters.q);
  }

  function update(patch: EnquiryFilterPatch) {
    setParams((prev) => withEnquiryFilters(prev, { page: undefined, ...patch }));
  }

  let content: ReactNode;
  if (list.isError) {
    content = <ApiErrorView error={list.error} onRetry={() => void list.refetch()} />;
  } else if (list.isPending) {
    content = <LoadingState label="Loading enquiries" />;
  } else {
    const { items, total, page } = list.data;
    const totalPages = Math.max(1, Math.ceil(total / ENQUIRY_PAGE_SIZE));
    const first = items.length === 0 ? 0 : (page - 1) * ENQUIRY_PAGE_SIZE + 1;
    const last = (page - 1) * ENQUIRY_PAGE_SIZE + items.length;
    content = (
      <div className="space-y-4">
        {items.length === 0 ? (
          <p
            role="status"
            className="rounded-md border border-border bg-surface p-6 text-center text-sm text-muted-foreground"
          >
            {hasActiveEnquiryFilters(filters)
              ? "No enquiries match these filters."
              : "No enquiries yet."}
          </p>
        ) : isDesktop ? (
          <EnquiryTable enquiries={items} />
        ) : (
          <EnquiryCards enquiries={items} />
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
    <section className="max-w-6xl space-y-6" aria-labelledby="enquiries-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 id="enquiries-heading" className="text-2xl font-semibold text-foreground">
          Enquiries
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          {canExport ? (
            <ExportCsvButton run={() => enquiriesApi.exportCsv(toEnquiryExportQuery(filters))} />
          ) : null}
          {canCreate ? (
            <Button asChild>
              <Link to="/sales/enquiries/new">New enquiry</Link>
            </Button>
          ) : null}
        </div>
      </div>

      <form
        role="search"
        aria-label="Filter enquiries"
        onSubmit={(event) => event.preventDefault()}
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="space-y-2 lg:col-span-2">
          <Label htmlFor="enquiry-search">Search</Label>
          <Input
            id="enquiry-search"
            type="search"
            placeholder="Customer name, phone or destination"
            autoComplete="off"
            maxLength={100}
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="enquiry-stage">Stage</Label>
          <Select
            id="enquiry-stage"
            value={filters.stage ?? ""}
            onChange={(event) => update({ stage: event.target.value || undefined })}
          >
            <option value="">All stages</option>
            {ENQUIRY_STAGE_KEYS.map((stage) => (
              <option key={stage} value={stage}>
                {STAGE_LABELS[stage]}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="enquiry-status">Status</Label>
          <Select
            id="enquiry-status"
            value={filters.status ?? ""}
            onChange={(event) => update({ status: event.target.value || undefined })}
          >
            <option value="">All statuses</option>
            {ENQUIRY_STATUSES.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="enquiry-priority">Priority</Label>
          <Select
            id="enquiry-priority"
            value={filters.priority ?? ""}
            onChange={(event) => update({ priority: event.target.value || undefined })}
          >
            <option value="">All priorities</option>
            {ENQUIRY_PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>
                {PRIORITY_LABELS[priority]}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="enquiry-sort">Sort by</Label>
          <Select
            id="enquiry-sort"
            value={filters.sort}
            onChange={(event) =>
              update({
                sort: event.target.value === DEFAULT_ENQUIRY_SORT ? undefined : event.target.value,
              })
            }
          >
            {ENQUIRY_SORTS.map((sort) => (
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
      {filters.customerId ? (
        <p role="status" className="text-sm text-muted-foreground">
          Showing the enquiries of one customer.
        </p>
      ) : null}
      {filters.createdFrom ? (
        <p role="status" className="text-sm text-muted-foreground">
          Showing enquiries created since {formatCalendarDate(filters.createdFrom)}.
        </p>
      ) : null}
      {hasActiveEnquiryFilters(filters) ? (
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
