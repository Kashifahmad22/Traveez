import type { QueryClient } from "@tanstack/react-query";
import type { EmployeeSummary } from "@ghar/contracts";

/**
 * Names of employees already loaded in the list caches, keyed by id. Used only for labels (for example
 * the re-apply results table). Ids with no cached name are shown as ids; nothing is fetched for them.
 */
export function cachedEmployeeNames(queryClient: QueryClient): Map<string, string> {
  const names = new Map<string, string>();
  for (const [, data] of queryClient.getQueriesData<{ items: EmployeeSummary[] }>({
    queryKey: ["admin", "employees"],
  })) {
    for (const employee of data?.items ?? []) names.set(employee.id, employee.name);
  }
  return names;
}
