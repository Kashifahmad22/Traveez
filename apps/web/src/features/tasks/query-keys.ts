import type { TaskListQuery } from "@ghar/contracts";

/**
 * TanStack keys for CRM-5 tasks. `["tasks"]` is the prefix for every task query (lists, the record panels,
 * single tasks and assignee candidates), so one invalidation refreshes them all after a write.
 */
export const taskKeys = {
  all: ["tasks"] as const,
  lists: ["tasks", "list"] as const,
  list: (query: TaskListQuery) => ["tasks", "list", query] as const,
  candidates: (q: string) => ["tasks", "candidates", q] as const,
};
