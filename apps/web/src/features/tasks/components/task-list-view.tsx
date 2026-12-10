import type { Task, TaskListQuery } from "@ghar/contracts";
import { useState } from "react";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { TASK_PAGE_SIZE } from "../api/tasks-api";
import { useTaskList } from "../hooks/use-task-queries";
import { TaskRow } from "./task-row";

export type TaskListBase = Omit<TaskListQuery, "page" | "pageSize">;

/**
 * One paged task list. The parent gives the view and filters and changes its `key` when they change, so paging
 * starts again at page 1. Loading, error and empty states are shown here; the total counts only tasks the
 * caller may see (the server excludes private ones).
 */
export function TaskListView({
  base,
  emptyMessage,
  onCompleted,
}: {
  base: TaskListBase;
  emptyMessage: string;
  onCompleted?: (done: Task) => void;
}) {
  const [page, setPage] = useState(1);
  const list = useTaskList({ ...base, page, pageSize: TASK_PAGE_SIZE });

  if (list.isPending) return <LoadingState label="Loading tasks" />;
  if (!list.data) {
    return <ApiErrorView error={list.error} onRetry={() => void list.refetch()} />;
  }

  const { items, total } = list.data;
  if (items.length === 0) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {emptyMessage}
      </p>
    );
  }

  const first = (page - 1) * TASK_PAGE_SIZE + 1;
  const last = Math.min(page * TASK_PAGE_SIZE, total);
  const hasPrevious = page > 1;
  const hasNext = page * TASK_PAGE_SIZE < total;
  return (
    <div className="space-y-3">
      <ul className="space-y-3">
        {items.map((task) => (
          <TaskRow key={task.id} task={task} onCompleted={onCompleted} />
        ))}
      </ul>
      {list.isError ? (
        <p role="alert" className="text-sm text-danger">
          Could not refresh the list. The figures shown may be out of date.
        </p>
      ) : null}
      <nav aria-label="Task pages" className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="text-sm text-muted-foreground">
          {`Showing ${first}–${last} of ${total}`}
        </p>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={!hasPrevious || list.isFetching}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            Previous
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!hasNext || list.isFetching}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </Button>
        </div>
      </nav>
    </div>
  );
}
