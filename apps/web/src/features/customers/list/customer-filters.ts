import {
  customerExportQuerySchema,
  customerLifecycleSchema,
  customerListQuerySchema,
  customerTypeSchema,
  type CustomerExportQuery,
  type CustomerListQuery,
} from "@ghar/contracts";
import type { CustomerLifecycle, CustomerType } from "../labels";

export const CUSTOMER_PAGE_SIZE = 25;
export const CUSTOMER_SEARCH_DEBOUNCE_MS = 300;
export const DEFAULT_CUSTOMER_SORT = "-updatedAt";

/** Filter state. It lives in the URL (?q=&type=&lifecycle=&archived=1&sort=&page=), never in storage. */
export interface CustomerFilters {
  page: number;
  q: string;
  type: CustomerType | undefined;
  lifecycle: CustomerLifecycle | undefined;
  includeArchived: boolean;
  sort: CustomerListQuery["sort"];
}

/** Invalid URL values fall back to "no filter", so a hand-edited URL cannot break the page. */
export function parseCustomerFilters(params: URLSearchParams): CustomerFilters {
  const page = Number(params.get("page"));
  const type = customerTypeSchema.safeParse(params.get("type"));
  const lifecycle = customerLifecycleSchema.safeParse(params.get("lifecycle"));
  const sort = customerListQuerySchema.shape.sort.safeParse(params.get("sort") ?? undefined);
  return {
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    q: (params.get("q") ?? "").trim().slice(0, 100),
    type: type.success ? type.data : undefined,
    lifecycle: lifecycle.success ? lifecycle.data : undefined,
    includeArchived: params.get("archived") === "1",
    sort: sort.success ? sort.data : DEFAULT_CUSTOMER_SORT,
  };
}

/** The request the contract's list query accepts. Filters narrow the caller's scope on the server. */
export function toCustomerListQuery(filters: CustomerFilters): CustomerListQuery {
  return customerListQuerySchema.parse({
    page: filters.page,
    pageSize: CUSTOMER_PAGE_SIZE,
    ...(filters.q ? { q: filters.q } : {}),
    ...(filters.type ? { type: filters.type } : {}),
    ...(filters.lifecycle ? { lifecycle: filters.lifecycle } : {}),
    includeArchived: filters.includeArchived ? "true" : "false",
    sort: filters.sort,
  });
}

/**
 * The CSV export request for the same filters as the list (CRM-6): no page, page size or sort. The
 * export schema is the list schema without paging, so the server sees exactly the filters on screen.
 */
export function toCustomerExportQuery(filters: CustomerFilters): CustomerExportQuery {
  return customerExportQuerySchema.parse({
    ...(filters.q ? { q: filters.q } : {}),
    ...(filters.type ? { type: filters.type } : {}),
    ...(filters.lifecycle ? { lifecycle: filters.lifecycle } : {}),
    includeArchived: filters.includeArchived ? "true" : "false",
  });
}

export type CustomerFilterPatch = Partial<
  Record<"page" | "q" | "type" | "lifecycle" | "archived" | "sort", string | undefined>
>;

/** Copy of the params with the patch applied. An empty or undefined value removes the key. */
export function withCustomerFilters(
  params: URLSearchParams,
  patch: CustomerFilterPatch,
): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === "") next.delete(key);
    else next.set(key, value);
  }
  return next;
}

export function hasActiveCustomerFilters(filters: CustomerFilters): boolean {
  return (
    filters.q !== "" ||
    filters.type !== undefined ||
    filters.lifecycle !== undefined ||
    filters.includeArchived
  );
}
