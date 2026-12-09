import { idSchema, vehicleListQuerySchema, VEHICLE_TYPES } from "@ghar/contracts";
import { CATALOG_PAGE_SIZE, type VehicleListQuery } from "../api/catalog-api";
import { pickEnum } from "../shared/list-params";

export type VehicleSort = "name" | "-updatedAt";
export const VEHICLE_SORTS: readonly VehicleSort[] = ["name", "-updatedAt"];

/** Filter state. It lives in the URL: ?q=&city=&type=&seats=&supplier=&archived=1&sort=&page=. */
export interface VehicleFilters {
  page: number;
  q: string;
  city: string;
  vehicleType: (typeof VEHICLE_TYPES)[number] | undefined;
  minSeats: number | undefined;
  supplierId: string | undefined;
  includeArchived: boolean;
  sort: VehicleSort;
}

/** Invalid URL values fall back to "no filter". */
export function parseVehicleFilters(params: URLSearchParams): VehicleFilters {
  const page = Number(params.get("page"));
  const supplier = params.get("supplier");
  const seats = Number(params.get("seats"));
  return {
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    q: (params.get("q") ?? "").trim().slice(0, 100),
    city: (params.get("city") ?? "").trim().slice(0, 100),
    vehicleType: pickEnum(params.get("type"), VEHICLE_TYPES),
    minSeats: Number.isInteger(seats) && seats >= 1 && seats <= 60 ? seats : undefined,
    supplierId: supplier !== null && idSchema.safeParse(supplier).success ? supplier : undefined,
    includeArchived: params.get("archived") === "1",
    sort: pickEnum(params.get("sort"), VEHICLE_SORTS) ?? "name",
  };
}

/** The request the contract's list query accepts. */
export function toVehicleListQuery(filters: VehicleFilters): VehicleListQuery {
  return vehicleListQuerySchema.parse({
    page: filters.page,
    pageSize: CATALOG_PAGE_SIZE,
    ...(filters.q ? { q: filters.q } : {}),
    ...(filters.city ? { city: filters.city } : {}),
    ...(filters.vehicleType ? { vehicleType: filters.vehicleType } : {}),
    ...(filters.minSeats ? { minSeats: filters.minSeats } : {}),
    ...(filters.supplierId ? { supplierId: filters.supplierId } : {}),
    includeArchived: filters.includeArchived ? "true" : "false",
    sort: filters.sort,
  });
}

export function hasActiveVehicleFilters(filters: VehicleFilters): boolean {
  return (
    filters.q !== "" ||
    filters.city !== "" ||
    filters.vehicleType !== undefined ||
    filters.minSeats !== undefined ||
    filters.supplierId !== undefined ||
    filters.includeArchived
  );
}
