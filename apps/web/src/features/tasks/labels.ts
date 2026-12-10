import type { TaskStatus, TaskType, TaskListQuery } from "@ghar/contracts";
import type { TabDef } from "@/components/ui/tabs";

export const TASK_TYPE_LABELS: Record<TaskType, string> = {
  FOLLOW_UP: "Follow-up",
  GENERAL: "General task",
  PAYMENT_REMINDER: "Payment reminder",
};

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  OPEN: "Open",
  DONE: "Done",
  CANCELLED: "Cancelled",
};

export type TaskTab = "today" | "overdue" | "upcoming" | "none" | "created" | "all";

export const TASK_TABS: readonly TabDef<TaskTab>[] = [
  { id: "today", label: "Today" },
  { id: "overdue", label: "Overdue" },
  { id: "upcoming", label: "Upcoming" },
  { id: "none", label: "No due date" },
  { id: "created", label: "Created by me" },
  { id: "all", label: "All" },
];

/** Due tabs narrow the caller's own tasks (assigned to them) by due date. The other two tabs do not. */
export function tabQuery(tab: TaskTab): Pick<TaskListQuery, "view" | "due"> {
  switch (tab) {
    case "today":
      return { view: "assigned", due: "today" };
    case "overdue":
      return { view: "assigned", due: "overdue" };
    case "upcoming":
      return { view: "assigned", due: "upcoming" };
    case "none":
      return { view: "assigned", due: "none" };
    case "created":
      return { view: "created" };
    case "all":
      return { view: "all" };
  }
}

/**
 * The due tab named by ?due= (the dashboard's follow-up figures link here). Only today and overdue are
 * accepted; anything else opens the default tab, Today.
 */
export function dueTabFromParam(raw: string | null): TaskTab {
  return raw === "overdue" ? "overdue" : "today";
}

/** Due tabs only narrow open tasks (the server's rule), so the page says so when another status is shown. */
export function isDueTab(tab: TaskTab): boolean {
  return tab === "today" || tab === "overdue" || tab === "upcoming" || tab === "none";
}
