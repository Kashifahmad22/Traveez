import { keepPreviousData, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { HOTEL_CATEGORIES, hasPermission, permissionKey, type HotelSummary } from "@ghar/contracts";
import { useCallback, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { useMediaQuery } from "@/lib/use-media-query";
import { hotelsApi, type HotelListQuery } from "../api/catalog-api";
import { CATALOG_SORT_LABELS, HOTEL_CATEGORY_LABELS } from "../labels";
import { catalogKeys } from "../query-keys";
import { ListPagination } from "../shared/list-pagination";
import { patchParams, useDebouncedText } from "../shared/list-params";
import { useSupplierOptions } from "../shared/supplier-picker";
import {
  HOTEL_SORTS,
  hasActiveHotelFilters,
  parseHotelFilters,
  toHotelListQuery,
  type HotelFilters,
} from "./hotel-filters";
import { HotelCards, HotelTable } from "./hotel-results";

export const HOTELS_PATH = "/catalog/hotel-properties";

/** Hotel properties (ENG-1). Filters live in the URL; the total is the server's count. */
export function HotelListPage() {
  const user = useAuthenticatedUser();
  const [params, setParams] = useSearchParams();
  const filters = parseHotelFilters(params);
  const query = toHotelListQuery(filters);
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const canCreate = hasPermission(user, permissionKey("hotels", "create"));

  const list = useQuery({
    queryKey: catalogKeys.hotels.list(query),
    queryFn: ({ signal }) => hotelsApi.list(query, signal),
    placeholderData: keepPreviousData,
  });

  const update = useCallback(
    (patch: Readonly<Record<string, string | undefined>>) =>
      setParams((prev) => patchParams(prev, { page: undefined, ...patch })),
    [setParams],
  );
  const commitQ = useCallback(
    (next: string) =>
      setParams((prev) => patchParams(prev, { q: next || undefined, page: undefined }), {
        replace: true,
      }),
    [setParams],
  );
  const commitCity = useCallback(
    (next: string) =>
      setParams((prev) => patchParams(prev, { city: next || undefined, page: undefined }), {
        replace: true,
      }),
    [setParams],
  );
  const [searchText, setSearchText] = useDebouncedText(filters.q, commitQ);
  const [cityText, setCityText] = useDebouncedText(filters.city, commitCity);

  return (
    <section className="max-w-6xl space-y-6" aria-labelledby="hotel-properties-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 id="hotel-properties-heading" className="text-2xl font-semibold text-foreground">
          Hotel properties
        </h1>
        {canCreate ? (
          <Button asChild>
            <Link to={`${HOTELS_PATH}/new`}>New hotel</Link>
          </Button>
        ) : null}
      </div>

      <form
        role="search"
        aria-label="Filter hotel properties"
        onSubmit={(event) => event.preventDefault()}
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="space-y-2 lg:col-span-2">
          <Label htmlFor="hotel-search">Search</Label>
          <Input
            id="hotel-search"
            type="search"
            placeholder="Hotel name"
            autoComplete="off"
            maxLength={100}
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="hotel-city">City</Label>
          <Input
            id="hotel-city"
            type="text"
            autoComplete="off"
            maxLength={100}
            value={cityText}
            onChange={(event) => setCityText(event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="hotel-star">Category</Label>
          <Select
            id="hotel-star"
            value={filters.starCategory ?? ""}
            onChange={(event) => update({ star: event.target.value || undefined })}
          >
            <option value="">All categories</option>
            {HOTEL_CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {HOTEL_CATEGORY_LABELS[category]}
              </option>
            ))}
          </Select>
        </div>
        <HotelFilterRow filters={filters} onUpdate={update} />
      </form>

      {hasActiveHotelFilters(filters) ? (
        <div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearchText("");
              setCityText("");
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
        <HotelListBody
          list={list}
          query={query}
          filters={filters}
          isDesktop={isDesktop}
          onPage={(page) => update({ page: String(page) })}
        />
      </div>
    </section>
  );
}

/** Supplier, sort and the include-archived switch. */
function HotelFilterRow({
  filters,
  onUpdate,
}: {
  filters: HotelFilters;
  onUpdate: (patch: Readonly<Record<string, string | undefined>>) => void;
}) {
  const suppliers = useSupplierOptions("hotel", true);
  return (
    <>
      <div className="space-y-2">
        <Label htmlFor="hotel-supplier">Supplier</Label>
        <Select
          id="hotel-supplier"
          value={filters.supplierId ?? ""}
          disabled={suppliers.isPending}
          onChange={(event) => onUpdate({ supplier: event.target.value || undefined })}
        >
          <option value="">All suppliers</option>
          {(suppliers.data?.items ?? []).map((supplier) => (
            <option key={supplier.id} value={supplier.id}>
              {supplier.name}
              {supplier.archived ? " (archived)" : ""}
            </option>
          ))}
        </Select>
      </div>
      <div className="space-y-2">
        <Label htmlFor="hotel-sort">Sort by</Label>
        <Select
          id="hotel-sort"
          value={filters.sort}
          onChange={(event) =>
            onUpdate({ sort: event.target.value === "name" ? undefined : event.target.value })
          }
        >
          {HOTEL_SORTS.map((sort) => (
            <option key={sort} value={sort}>
              {CATALOG_SORT_LABELS[sort]}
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
    </>
  );
}

function HotelListBody({
  list,
  query,
  filters,
  isDesktop,
  onPage,
}: {
  list: UseQueryResult<{ items: HotelSummary[]; page: number; total: number }>;
  query: HotelListQuery;
  filters: HotelFilters;
  isDesktop: boolean;
  onPage: (page: number) => void;
}) {
  if (list.isError) {
    return <ApiErrorView error={list.error} onRetry={() => void list.refetch()} />;
  }
  if (list.isPending || !list.data) return <LoadingState label="Loading hotel properties" />;

  const { items, total, page } = list.data;
  const detailPath = (hotelId: string) => `${HOTELS_PATH}/${hotelId}`;
  const results: ReactNode =
    items.length === 0 ? (
      <p
        role="status"
        className="rounded-md border border-border bg-surface p-6 text-center text-sm text-muted-foreground"
      >
        {hasActiveHotelFilters(filters)
          ? "No hotel properties match these filters."
          : "No hotel properties yet."}
      </p>
    ) : isDesktop ? (
      <HotelTable hotels={items} detailPath={detailPath} />
    ) : (
      <HotelCards hotels={items} detailPath={detailPath} />
    );

  return (
    <div className="space-y-4">
      {results}
      <ListPagination
        page={page}
        total={total}
        pageSize={query.pageSize}
        shown={items.length}
        onPage={onPage}
      />
    </div>
  );
}
