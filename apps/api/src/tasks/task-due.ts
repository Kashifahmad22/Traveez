/**
 * Due dates of tasks (CRM-5-BE, D-081 (5)). The server decides every calendar question in
 * Asia/Kolkata: `dueDate` is the IST date of `dueAt`, and the due filters are IST day windows.
 * India has no daylight saving time, so an IST day is always exactly 24 hours and starts at
 * `T00:00:00+05:30`. Pure functions: no I/O, unit-tested in test/tasks-due.spec.ts.
 */
import type { Prisma } from "../generated/prisma/client";

export const TASK_TIME_ZONE = "Asia/Kolkata";
const DAY_MS = 24 * 60 * 60 * 1000;

/** The IST calendar date (YYYY-MM-DD) of an instant. */
export function istDateOf(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TASK_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

/** The first instant of an IST calendar date (YYYY-MM-DD). */
export function istDayStart(date: string): Date {
  return new Date(`${date}T00:00:00+05:30`);
}

/** The IST calendar date after `date` (YYYY-MM-DD). */
export function istNextDate(date: string): string {
  return istDateOf(new Date(istDayStart(date).getTime() + DAY_MS));
}

export type DueFilter = "today" | "overdue" | "upcoming" | "none";

/**
 * The `dueAt` condition of a due filter, relative to the IST day `today`:
 * today = the whole IST day (including times already passed); overdue = a day before today;
 * upcoming = a day after today; none = no due date.
 */
export function dueWhere(due: DueFilter, today: string): Prisma.TaskWhereInput {
  const start = istDayStart(today);
  const end = new Date(start.getTime() + DAY_MS);
  switch (due) {
    case "today":
      return { dueAt: { gte: start, lt: end } };
    case "overdue":
      return { dueAt: { lt: start } };
    case "upcoming":
      return { dueAt: { gte: end } };
    case "none":
      return { dueAt: null };
  }
}

/** `isOverdue` of the view: OPEN and due before now. */
export function isOverdueAt(status: string, dueAt: Date | null, now: Date): boolean {
  return status === "OPEN" && dueAt !== null && dueAt.getTime() < now.getTime();
}
