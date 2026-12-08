import {
  GST_VERIFICATION_STATES,
  SUPPLIER_SORTS,
  supplierListQuerySchema,
  supplierCategorySchema,
  type SupplierCategory,
  type SupplierFamily,
  type SupplierListQuery,
} from "@ghar/contracts";
import { SUPPLIER_PAGE_SIZE } from "../api/suppliers-api";
import { FAMILY_CONFIG } from "../family";

export const SUPPLIER_SEARCH_DEBOUNCE_MS = 300;
export const DEFAULT_SUPPLIER_SORT = "name";

export type GstVerificationFilter = (typeof GST_VERIFICATION_STATES)[number];
export type SupplierSort = (typeof SUPPLIER_SORTS)[number];

/** Filter state. It lives in the URL (?q=&category=&gst=&archived=1&sort=&page=). */
export interface SupplierFilters {
  page: number;
  q: string;
  category: SupplierCategory | undefined;
  gstVerification: GstVerificationFilter | undefined;
  includeArchived: boolean;
  sort: SupplierSort;
}

function pick<T extends string>(value: string | null, allowed: readonly T[]): T | undefined {
  return allowed.find((item) => item === value);
}

/**
 * Invalid URL values fall back to "no filter". The category filter exists only on the other-suppliers
 * list: the hotel and transport lists are already fixed to their category by the route.
 */
export function parseSupplierFilters(
  params: URLSearchParams,
  family: SupplierFamily,
): SupplierFilters {
  const page = Number(params.get("page"));
  const categoryValue = supplierCategorySchema.safeParse(params.get("category"));
  const category =
    family === "other" &&
    categoryValue.success &&
    FAMILY_CONFIG[family].categories.includes(categoryValue.data)
      ? categoryValue.data
      : undefined;
  return {
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    q: (params.get("q") ?? "").trim().slice(0, 100),
    category,
    gstVerification: pick(params.get("gst"), GST_VERIFICATION_STATES),
    includeArchived: params.get("archived") === "1",
    sort: pick(params.get("sort"), SUPPLIER_SORTS) ?? DEFAULT_SUPPLIER_SORT,
  };
}

/** The request the contract's list query accepts. */
export function toSupplierListQuery(filters: SupplierFilters): SupplierListQuery {
  return supplierListQuerySchema.parse({
    page: filters.page,
    pageSize: SUPPLIER_PAGE_SIZE,
    ...(filters.q ? { q: filters.q } : {}),
    ...(filters.category ? { category: filters.category } : {}),
    ...(filters.gstVerification ? { gstVerification: filters.gstVerification } : {}),
    includeArchived: filters.includeArchived ? "true" : "false",
    sort: filters.sort,
  });
}

export type SupplierFilterPatch = Partial<
  Record<"page" | "q" | "category" | "gst" | "archived" | "sort", string | undefined>
>;

/** Copy of the params with the patch applied. An empty or undefined value removes the key. */
export function withSupplierFilters(
  params: URLSearchParams,
  patch: SupplierFilterPatch,
): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === "") next.delete(key);
    else next.set(key, value);
  }
  return next;
}

export function hasActiveSupplierFilters(filters: SupplierFilters): boolean {
  return (
    filters.q !== "" ||
    filters.category !== undefined ||
    filters.gstVerification !== undefined ||
    filters.includeArchived
  );
}
