import type { Task } from "@ghar/contracts";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw/server";
import { taskPage } from "@/test/task-fixtures";

export const API = "/api/v1";
export const TASKS_URL = `${API}/tasks`;

/**
 * Serves GET /tasks with these rows and total, and records each request URL in `seen` (oldest first). Added
 * with server.use, so it wins over the empty default for the rest of the test.
 */
export function serveTasks(items: Task[], seen: URL[] = [], total = items.length) {
  server.use(
    http.get(TASKS_URL, ({ request }) => {
      seen.push(new URL(request.url));
      return HttpResponse.json(taskPage(items, total));
    }),
  );
  return seen;
}

/** The query string of a recorded request as a plain object ({} when there is no request yet). */
export function paramsOf(url: URL | undefined): Record<string, string> {
  return url ? Object.fromEntries(url.searchParams) : {};
}

/** A candidate page with these employees, as the assignee endpoint returns it. */
export function candidatePage(
  items: { employeeId: string; name: string; departmentName: string | null }[],
) {
  return { items, page: 1, pageSize: 25, total: items.length };
}
