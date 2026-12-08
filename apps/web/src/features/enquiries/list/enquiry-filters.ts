import {
  ENQUIRY_PRIORITIES,
  ENQUIRY_SORTS,
  ENQUIRY_STATUSES,
  enquiryListQuerySchema,
  idSchema,
  type EnquiryListQuery,
} from "@ghar/contracts";
import { ENQUIRY_PAGE_SIZE } from "../api/enquiries-api";

export const ENQUIRY_SEARCH_DEBOUNCE_MS = 300;
export const DEFAULT_ENQUIRY_SORT = "-updatedAt";

/** Filter state. It lives in the URL (?q=&status=&priority=&customerId=&archived=1&sort=&page=). */
export interface EnquiryFilters {
  page: number;
  q: string;
  status: (typeof ENQUIRY_STATUSES)[number] | undefined;
  priority: (typeof ENQUIRY_PRIORITIES)[number] | undefined;
  customerId: string | undefined;
  includeArchived: boolean;
  sort: (typeof ENQUIRY_SORTS)[number];
}

function pick<T extends string>(value: string | null, allowed: readonly T[]): T | undefined {
  return allowed.find((item) => item === value);
}

/** Invalid URL values fall back to "no filter", so a hand-edited URL cannot break the page. */
export function parseEnquiryFilters(params: URLSearchParams): EnquiryFilters {
  const page = Number(params.get("page"));
  const customer = idSchema.safeParse(params.get("customerId"));
  return {
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    q: (params.get("q") ?? "").trim().slice(0, 100),
    status: pick(params.get("status"), ENQUIRY_STATUSES),
    priority: pick(params.get("priority"), ENQUIRY_PRIORITIES),
    customerId: customer.success ? customer.data : undefined,
    includeArchived: params.get("archived") === "1",
    sort: pick(params.get("sort"), ENQUIRY_SORTS) ?? DEFAULT_ENQUIRY_SORT,
  };
}

/** The request the contract's list query accepts. */
export function toEnquiryListQuery(filters: EnquiryFilters): EnquiryListQuery {
  return enquiryListQuerySchema.parse({
    page: filters.page,
    pageSize: ENQUIRY_PAGE_SIZE,
    ...(filters.q ? { q: filters.q } : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.priority ? { priority: filters.priority } : {}),
    ...(filters.customerId ? { customerId: filters.customerId } : {}),
    includeArchived: filters.includeArchived ? "true" : "false",
    sort: filters.sort,
  });
}

export type EnquiryFilterPatch = Partial<
  Record<
    "page" | "q" | "status" | "priority" | "customerId" | "archived" | "sort",
    string | undefined
  >
>;

/** Copy of the params with the patch applied. An empty or undefined value removes the key. */
export function withEnquiryFilters(
  params: URLSearchParams,
  patch: EnquiryFilterPatch,
): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === "") next.delete(key);
    else next.set(key, value);
  }
  return next;
}

export function hasActiveEnquiryFilters(filters: EnquiryFilters): boolean {
  return (
    filters.q !== "" ||
    filters.status !== undefined ||
    filters.priority !== undefined ||
    filters.customerId !== undefined ||
    filters.includeArchived
  );
}
