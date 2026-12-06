import { idSchema, userStatusSchema } from "@ghar/contracts";
import type { employeeListQuerySchema } from "@ghar/contracts";
import type { In } from "../api/admin-api";
import type { UserStatus } from "./employee-badges";

export const EMPLOYEE_PAGE_SIZE = 25;
export const SEARCH_DEBOUNCE_MS = 300;

/** Filter state. It lives in the URL (?q=&status=&departmentId=&page=), never in browser storage. */
export interface EmployeeFilters {
  page: number;
  q: string;
  status: UserStatus | undefined;
  departmentId: string | undefined;
}

export type EmployeeListQuery = In<typeof employeeListQuerySchema>;

/** Reads the URL. Invalid values fall back to "no filter", so a hand-edited URL cannot break the page. */
export function parseEmployeeFilters(params: URLSearchParams): EmployeeFilters {
  const page = Number(params.get("page"));
  const status = userStatusSchema.safeParse(params.get("status"));
  const departmentId = idSchema.safeParse(params.get("departmentId"));
  return {
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    q: (params.get("q") ?? "").trim().slice(0, 100),
    status: status.success ? status.data : undefined,
    departmentId: departmentId.success ? departmentId.data : undefined,
  };
}

export function toListQuery(filters: EmployeeFilters): EmployeeListQuery {
  return {
    page: filters.page,
    pageSize: EMPLOYEE_PAGE_SIZE,
    ...(filters.q ? { q: filters.q } : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.departmentId ? { departmentId: filters.departmentId } : {}),
  };
}

export type FilterPatch = Partial<
  Record<"page" | "q" | "status" | "departmentId", string | undefined>
>;

/** Returns a copy of the params with the patch applied. An empty or undefined value removes the key. */
export function withFilters(params: URLSearchParams, patch: FilterPatch): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === "") next.delete(key);
    else next.set(key, value);
  }
  return next;
}

export function hasActiveFilters(filters: EmployeeFilters): boolean {
  return filters.q !== "" || filters.status !== undefined || filters.departmentId !== undefined;
}
