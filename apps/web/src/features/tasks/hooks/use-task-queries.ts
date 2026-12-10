import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { TaskListQuery } from "@ghar/contracts";
import { tasksApi } from "../api/tasks-api";
import { taskKeys } from "../query-keys";

/**
 * One page of tasks for a view. The previous page stays on screen while the next one loads, so paging does not
 * flash the list. `enabled` is false when the caller may not view tasks (no request is made).
 */
export function useTaskList(query: TaskListQuery, enabled = true) {
  return useQuery({
    queryKey: taskKeys.list(query),
    queryFn: ({ signal }) => tasksApi.list(query, signal),
    placeholderData: keepPreviousData,
    enabled,
  });
}
