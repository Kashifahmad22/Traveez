import { HOTEL_CATEGORIES, hotelListQuerySchema, idSchema } from "@ghar/contracts";
import { CATALOG_PAGE_SIZE, type HotelListQuery } from "../api/catalog-api";
import { pickEnum } from "../shared/list-params";

export type HotelSort = "name" | "-updatedAt";
export const HOTEL_SORTS: readonly HotelSort[] = ["name", "-updatedAt"];

/** Filter state. It lives in the URL: ?q=&city=&star=&supplier=&archived=1&sort=&page=. */
export interface HotelFilters {
  page: number;
  q: string;
  city: string;
  starCategory: (typeof HOTEL_CATEGORIES)[number] | undefined;
  supplierId: string | undefined;
  includeArchived: boolean;
  sort: HotelSort;
}

/** Invalid URL values fall back to "no filter". */
export function parseHotelFilters(params: URLSearchParams): HotelFilters {
  const page = Number(params.get("page"));
  const supplier = params.get("supplier");
  return {
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    q: (params.get("q") ?? "").trim().slice(0, 100),
    city: (params.get("city") ?? "").trim().slice(0, 100),
    starCategory: pickEnum(params.get("star"), HOTEL_CATEGORIES),
    supplierId: supplier !== null && idSchema.safeParse(supplier).success ? supplier : undefined,
    includeArchived: params.get("archived") === "1",
    sort: pickEnum(params.get("sort"), HOTEL_SORTS) ?? "name",
  };
}

/** The request the contract's list query accepts. */
export function toHotelListQuery(filters: HotelFilters): HotelListQuery {
  return hotelListQuerySchema.parse({
    page: filters.page,
    pageSize: CATALOG_PAGE_SIZE,
    ...(filters.q ? { q: filters.q } : {}),
    ...(filters.city ? { city: filters.city } : {}),
    ...(filters.starCategory ? { starCategory: filters.starCategory } : {}),
    ...(filters.supplierId ? { supplierId: filters.supplierId } : {}),
    includeArchived: filters.includeArchived ? "true" : "false",
    sort: filters.sort,
  });
}

export function hasActiveHotelFilters(filters: HotelFilters): boolean {
  return (
    filters.q !== "" ||
    filters.city !== "" ||
    filters.starCategory !== undefined ||
    filters.supplierId !== undefined ||
    filters.includeArchived
  );
}
