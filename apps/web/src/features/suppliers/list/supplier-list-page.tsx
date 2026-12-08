import { keepPreviousData, useQuery, type UseQueryResult } from "@tanstack/react-query";
import {
  GST_VERIFICATION_STATES,
  hasPermission,
  permissionKey,
  SUPPLIER_SORTS,
  type SupplierFamily,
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
import { useMediaQuery } from "@/lib/use-media-query";
import { suppliersApi, SUPPLIER_PAGE_SIZE, type SupplierPage } from "../api/suppliers-api";
import { FAMILY_CONFIG } from "../family";
import { CATEGORY_LABELS, GST_VERIFICATION_FILTER_LABELS, SUPPLIER_SORT_LABELS } from "../labels";
import { supplierKeys } from "../query-keys";
import {
  hasActiveSupplierFilters,
  parseSupplierFilters,
  SUPPLIER_SEARCH_DEBOUNCE_MS,
  toSupplierListQuery,
  withSupplierFilters,
  type SupplierFilterPatch,
  type SupplierFilters,
} from "./supplier-filters";
import { SupplierCards, SupplierTable } from "./supplier-results";

/**
 * The supplier list of one family (hotel, transport or other). Filters live in the URL; the total is the
 * server's count. The API scopes every row, and a foreign-family category returns an empty page.
 */
export function SupplierListPage({ family }: { family: SupplierFamily }) {
  const user = useAuthenticatedUser();
  const config = FAMILY_CONFIG[family];
  const [params, setParams] = useSearchParams();
  const filters = parseSupplierFilters(params, family);
  const query = toSupplierListQuery(filters);
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const canCreate = hasPermission(user, permissionKey(config.module, "create"));
  const [searchText, setSearchText] = useState(filters.q);

  const list = useQuery({
    queryKey: supplierKeys.list(family, query),
    queryFn: ({ signal }) => suppliersApi[family].list(query, signal),
    placeholderData: keepPreviousData,
  });

  // Debounced search: the URL changes only after the user pauses typing.
  useEffect(() => {
    const next = searchText.trim();
    if (next === filters.q) return undefined;
    const timer = window.setTimeout(() => {
      setParams((prev) => withSupplierFilters(prev, { q: next || undefined, page: undefined }), {
        replace: true,
      });
    }, SUPPLIER_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchText, filters.q, setParams]);

  // When the URL's search changes outside this box (back button), the box follows it.
  const [syncedQ, setSyncedQ] = useState(filters.q);
  if (filters.q !== syncedQ) {
    setSyncedQ(filters.q);
    setSearchText(filters.q);
  }

  function update(patch: SupplierFilterPatch) {
    setParams((prev) => withSupplierFilters(prev, { page: undefined, ...patch }));
  }

  const detailPath = (supplierId: string) => `${config.navPath}/${supplierId}`;
  const titleId = `${family}-suppliers-heading`;

  return (
    <section className="max-w-6xl space-y-6" aria-labelledby={titleId}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 id={titleId} className="text-2xl font-semibold text-foreground">
          {config.title}
        </h1>
        {canCreate ? (
          <Button asChild>
            <Link to={`${config.navPath}/new`}>New supplier</Link>
          </Button>
        ) : null}
      </div>

      <SupplierFilterBar
        family={family}
        searchText={searchText}
        onSearchChange={setSearchText}
        filters={filters}
        onUpdate={update}
        onClear={() => {
          setSearchText("");
          setParams(() => new URLSearchParams());
        }}
      />

      <div
        aria-busy={list.isPlaceholderData ? true : undefined}
        className={list.isPlaceholderData ? "opacity-60" : undefined}
      >
        <SupplierListBody
          list={list}
          filters={filters}
          isDesktop={isDesktop}
          detailPath={detailPath}
          showCategory={family === "other"}
          onPage={(page) => update({ page: String(page) })}
        />
      </div>
    </section>
  );
}

function SupplierFilterBar({
  family,
  searchText,
  onSearchChange,
  filters,
  onUpdate,
  onClear,
}: {
  family: SupplierFamily;
  searchText: string;
  onSearchChange: (value: string) => void;
  filters: SupplierFilters;
  onUpdate: (patch: SupplierFilterPatch) => void;
  onClear: () => void;
}) {
  const showCategory = family === "other";
  return (
    <>
      <form
        role="search"
        aria-label="Filter suppliers"
        onSubmit={(event) => event.preventDefault()}
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="space-y-2 lg:col-span-2">
          <Label htmlFor={`${family}-supplier-search`}>Search</Label>
          <Input
            id={`${family}-supplier-search`}
            type="search"
            placeholder="Name, contact, phone or city"
            autoComplete="off"
            maxLength={100}
            value={searchText}
            onChange={(event) => onSearchChange(event.target.value)}
          />
        </div>
        {showCategory ? (
          <div className="space-y-2">
            <Label htmlFor={`${family}-supplier-category`}>Category</Label>
            <Select
              id={`${family}-supplier-category`}
              value={filters.category ?? ""}
              onChange={(event) => onUpdate({ category: event.target.value || undefined })}
            >
              <option value="">All categories</option>
              {FAMILY_CONFIG.other.categories.map((category) => (
                <option key={category} value={category}>
                  {CATEGORY_LABELS[category]}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
        <div className="space-y-2">
          <Label htmlFor={`${family}-supplier-gst`}>GST verification</Label>
          <Select
            id={`${family}-supplier-gst`}
            value={filters.gstVerification ?? ""}
            onChange={(event) => onUpdate({ gst: event.target.value || undefined })}
          >
            <option value="">All</option>
            {GST_VERIFICATION_STATES.map((state) => (
              <option key={state} value={state}>
                {GST_VERIFICATION_FILTER_LABELS[state]}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${family}-supplier-sort`}>Sort by</Label>
          <Select
            id={`${family}-supplier-sort`}
            value={filters.sort}
            onChange={(event) =>
              onUpdate({ sort: event.target.value === "name" ? undefined : event.target.value })
            }
          >
            {SUPPLIER_SORTS.map((sort) => (
              <option key={sort} value={sort}>
                {SUPPLIER_SORT_LABELS[sort]}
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
              onChange={(event) => onUpdate({ archived: event.target.checked ? "1" : undefined })}
            />
            Include archived
          </label>
        </div>
      </form>
      {hasActiveSupplierFilters(filters) ? (
        <div>
          <Button variant="ghost" size="sm" onClick={onClear}>
            Clear filters
          </Button>
        </div>
      ) : null}
    </>
  );
}

function SupplierListBody({
  list,
  filters,
  isDesktop,
  detailPath,
  showCategory,
  onPage,
}: {
  list: UseQueryResult<SupplierPage>;
  filters: SupplierFilters;
  isDesktop: boolean;
  detailPath: (supplierId: string) => string;
  showCategory: boolean;
  onPage: (page: number) => void;
}) {
  if (list.isError) {
    return <ApiErrorView error={list.error} onRetry={() => void list.refetch()} />;
  }
  if (list.isPending || !list.data) return <LoadingState label="Loading suppliers" />;

  const { items, total, page } = list.data;
  const totalPages = Math.max(1, Math.ceil(total / SUPPLIER_PAGE_SIZE));
  const first = items.length === 0 ? 0 : (page - 1) * SUPPLIER_PAGE_SIZE + 1;
  const last = (page - 1) * SUPPLIER_PAGE_SIZE + items.length;
  const results: ReactNode =
    items.length === 0 ? (
      <p
        role="status"
        className="rounded-md border border-border bg-surface p-6 text-center text-sm text-muted-foreground"
      >
        {hasActiveSupplierFilters(filters)
          ? "No suppliers match these filters."
          : "No suppliers yet."}
      </p>
    ) : isDesktop ? (
      <SupplierTable suppliers={items} detailPath={detailPath} showCategory={showCategory} />
    ) : (
      <SupplierCards suppliers={items} detailPath={detailPath} showCategory={showCategory} />
    );

  return (
    <div className="space-y-4">
      {results}
      <nav
        aria-label="Pagination"
        className="flex flex-wrap items-center justify-between gap-3 text-sm"
      >
        <p className="text-muted-foreground">
          {total === 0 ? "No results" : `Showing ${first}–${last} of ${total}`}
        </p>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
            Previous
          </Button>
          <span>
            Page {page} of {totalPages}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= totalPages}
            onClick={() => onPage(page + 1)}
          >
            Next
          </Button>
        </div>
      </nav>
    </div>
  );
}
