import { keepPreviousData, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { VEHICLE_TYPES, hasPermission, permissionKey, type VehicleSummary } from "@ghar/contracts";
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
import { vehiclesApi, type VehicleListQuery } from "../api/catalog-api";
import { CATALOG_SORT_LABELS, VEHICLE_TYPE_LABELS } from "../labels";
import { catalogKeys } from "../query-keys";
import { ListPagination } from "../shared/list-pagination";
import { patchParams, useDebouncedText } from "../shared/list-params";
import { useSupplierOptions } from "../shared/supplier-picker";
import {
  VEHICLE_SORTS,
  hasActiveVehicleFilters,
  parseVehicleFilters,
  toVehicleListQuery,
  type VehicleFilters,
} from "./vehicle-filters";
import { VehicleCards, VehicleTable } from "./vehicle-results";

export const VEHICLES_PATH = "/catalog/vehicles";

const SEAT_OPTIONS = [4, 7, 12, 20, 40] as const;

/** Vehicles (ENG-1). Filters live in the URL; the total is the server's count. */
export function VehicleListPage() {
  const user = useAuthenticatedUser();
  const [params, setParams] = useSearchParams();
  const filters = parseVehicleFilters(params);
  const query = toVehicleListQuery(filters);
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const canCreate = hasPermission(user, permissionKey("transport", "create"));

  const list = useQuery({
    queryKey: catalogKeys.vehicles.list(query),
    queryFn: ({ signal }) => vehiclesApi.list(query, signal),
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
    <section className="max-w-6xl space-y-6" aria-labelledby="vehicles-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 id="vehicles-heading" className="text-2xl font-semibold text-foreground">
          Vehicles
        </h1>
        {canCreate ? (
          <Button asChild>
            <Link to={`${VEHICLES_PATH}/new`}>New vehicle</Link>
          </Button>
        ) : null}
      </div>

      <form
        role="search"
        aria-label="Filter vehicles"
        onSubmit={(event) => event.preventDefault()}
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="space-y-2 lg:col-span-2">
          <Label htmlFor="vehicle-search">Search</Label>
          <Input
            id="vehicle-search"
            type="search"
            placeholder="Vehicle name"
            autoComplete="off"
            maxLength={100}
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="vehicle-city">Base city</Label>
          <Input
            id="vehicle-city"
            type="text"
            autoComplete="off"
            maxLength={100}
            value={cityText}
            onChange={(event) => setCityText(event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="vehicle-type-filter">Vehicle type</Label>
          <Select
            id="vehicle-type-filter"
            value={filters.vehicleType ?? ""}
            onChange={(event) => update({ type: event.target.value || undefined })}
          >
            <option value="">All types</option>
            {VEHICLE_TYPES.map((type) => (
              <option key={type} value={type}>
                {VEHICLE_TYPE_LABELS[type]}
              </option>
            ))}
          </Select>
        </div>
        <VehicleFilterRow filters={filters} onUpdate={update} />
      </form>

      {hasActiveVehicleFilters(filters) ? (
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
        <VehicleListBody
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

/** Seats, vendor, sort and the include-archived switch. */
function VehicleFilterRow({
  filters,
  onUpdate,
}: {
  filters: VehicleFilters;
  onUpdate: (patch: Readonly<Record<string, string | undefined>>) => void;
}) {
  const vendors = useSupplierOptions("transport", true);
  return (
    <>
      <div className="space-y-2">
        <Label htmlFor="vehicle-seats-filter">Seats</Label>
        <Select
          id="vehicle-seats-filter"
          value={filters.minSeats === undefined ? "" : String(filters.minSeats)}
          onChange={(event) => onUpdate({ seats: event.target.value || undefined })}
        >
          <option value="">Any number of seats</option>
          {SEAT_OPTIONS.map((seats) => (
            <option key={seats} value={seats}>
              At least {seats} seats
            </option>
          ))}
        </Select>
      </div>
      <div className="space-y-2">
        <Label htmlFor="vehicle-supplier">Vendor</Label>
        <Select
          id="vehicle-supplier"
          value={filters.supplierId ?? ""}
          disabled={vendors.isPending}
          onChange={(event) => onUpdate({ supplier: event.target.value || undefined })}
        >
          <option value="">All vendors</option>
          {(vendors.data?.items ?? []).map((vendor) => (
            <option key={vendor.id} value={vendor.id}>
              {vendor.name}
              {vendor.archived ? " (archived)" : ""}
            </option>
          ))}
        </Select>
      </div>
      <div className="space-y-2">
        <Label htmlFor="vehicle-sort">Sort by</Label>
        <Select
          id="vehicle-sort"
          value={filters.sort}
          onChange={(event) =>
            onUpdate({ sort: event.target.value === "name" ? undefined : event.target.value })
          }
        >
          {VEHICLE_SORTS.map((sort) => (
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

function VehicleListBody({
  list,
  query,
  filters,
  isDesktop,
  onPage,
}: {
  list: UseQueryResult<{ items: VehicleSummary[]; page: number; total: number }>;
  query: VehicleListQuery;
  filters: VehicleFilters;
  isDesktop: boolean;
  onPage: (page: number) => void;
}) {
  if (list.isError) {
    return <ApiErrorView error={list.error} onRetry={() => void list.refetch()} />;
  }
  if (list.isPending || !list.data) return <LoadingState label="Loading vehicles" />;

  const { items, total, page } = list.data;
  const detailPath = (vehicleId: string) => `${VEHICLES_PATH}/${vehicleId}`;
  const results: ReactNode =
    items.length === 0 ? (
      <p
        role="status"
        className="rounded-md border border-border bg-surface p-6 text-center text-sm text-muted-foreground"
      >
        {hasActiveVehicleFilters(filters) ? "No vehicles match these filters." : "No vehicles yet."}
      </p>
    ) : isDesktop ? (
      <VehicleTable vehicles={items} detailPath={detailPath} />
    ) : (
      <VehicleCards vehicles={items} detailPath={detailPath} />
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
