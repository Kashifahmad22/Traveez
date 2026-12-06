import { useQuery } from "@tanstack/react-query";
import { adminApi } from "./api/admin-api";
import { adminKeys } from "./query-keys";

/** Active departments (the API returns archived ones only when asked). */
export function useDepartments() {
  return useQuery({
    queryKey: adminKeys.departments(false),
    queryFn: ({ signal }) => adminApi.listDepartments(false, signal),
  });
}
