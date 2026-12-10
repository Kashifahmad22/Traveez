import type { RouteObject } from "react-router";
import { TaskListPage } from "./page/task-list-page";

export const TASKS_PATH = "/sales/follow-ups";

/**
 * CRM-5 screens keyed by the nav item path (/sales/follow-ups, followups.view). The list is the nav item's own
 * screen; every request it makes is still checked by the API.
 */
export const TASK_FEATURE_ROUTES: Readonly<Record<string, RouteObject[]>> = {
  [TASKS_PATH]: [{ index: true, element: <TaskListPage /> }],
};
