import type { DueInstalmentsQuery } from "@ghar/contracts";

/**
 * TanStack keys for instalment schedules (FIN-002). One key per booking for the schedule; the due list is keyed
 * by its filter and window. Payment and schedule writes invalidate `scheduleKeys.all`, so coverage and the due
 * list are re-read from the server together.
 */
export const scheduleKeys = {
  all: ["schedules"] as const,
  booking: (bookingId: string) => ["schedules", "booking", bookingId] as const,
  due: (filter: DueInstalmentsQuery["filter"], withinDays: number) =>
    ["schedules", "due", filter, withinDays] as const,
  dueAll: ["schedules", "due"] as const,
};
