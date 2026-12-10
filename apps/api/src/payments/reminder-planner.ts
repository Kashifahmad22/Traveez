/**
 * Payment reminder planning (FIN-003, D-082). Pure: given today (Asia/Kolkata), the booking status, the
 * organisation's offsets, the current schedule's instalments with their remaining amounts (from
 * schedule-allocation.ts) and the reminders already recorded for the booking, it says which reminder
 * tasks to create and which open ones to close. No amounts leave this function.
 *
 *   BEFORE_DUE: offsets.before ≠ null, remaining > 0, dueDate − before ≤ today ≤ dueDate
 *   AFTER_DUE:  offsets.after ≠ null, remaining > 0, today ≥ dueDate + after (catches up after downtime)
 *   A reminder (instalment seq + dueDate + kind) is created at most once, whatever became of its task.
 *   Open reminders close when the booking is CANCELLED, the instalment (seq + dueDate) is no longer in the
 *   current schedule, it is fully covered, or (BEFORE_DUE) the overdue reminder's day has come.
 */
import type { BookingStatus } from "@ghar/contracts";

export type ReminderKind = "BEFORE_DUE" | "AFTER_DUE";
export type ReminderCloseReason =
  "BOOKING_CANCELLED" | "SCHEDULE_CHANGED" | "INSTALMENT_PAID" | "OVERDUE_REMINDER_CREATED";

export interface ReminderOffsets {
  /** Days before the due date (0 = on the day); null = off. */
  before: number | null;
  /** Days after the due date; null = off. */
  after: number | null;
}

export interface PlannerInstalment {
  seq: number;
  label: string;
  dueDate: string; // YYYY-MM-DD
  remainingPaise: bigint;
}

export interface ExistingReminder {
  taskId: string;
  seq: number;
  dueDate: string;
  kind: ReminderKind;
  /** The reminder's task is still OPEN. */
  open: boolean;
}

export interface ReminderPlan {
  create: { seq: number; label: string; dueDate: string; kind: ReminderKind }[];
  close: { taskId: string; reason: ReminderCloseReason }[];
}

export function addDays(date: string, days: number): string {
  const t = Date.parse(`${date}T00:00:00Z`) + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

const keyOf = (seq: number, dueDate: string) => `${seq}|${dueDate}`;

export function planReminders(
  today: string,
  bookingStatus: BookingStatus,
  offsets: ReminderOffsets,
  instalments: readonly PlannerInstalment[],
  existing: readonly ExistingReminder[],
): ReminderPlan {
  const cancelled = bookingStatus === "CANCELLED";
  const byKey = new Map(instalments.map((i) => [keyOf(i.seq, i.dueDate), i]));
  const recorded = new Set(existing.map((r) => `${keyOf(r.seq, r.dueDate)}|${r.kind}`));
  const overdueDay = (dueDate: string) =>
    offsets.after !== null && today >= addDays(dueDate, offsets.after);

  const create: ReminderPlan["create"] = [];
  if (!cancelled) {
    const ordered = [...instalments].sort((a, b) =>
      a.dueDate === b.dueDate ? a.seq - b.seq : a.dueDate < b.dueDate ? -1 : 1,
    );
    for (const i of ordered) {
      if (i.remainingPaise <= 0n) continue;
      const base = { seq: i.seq, label: i.label, dueDate: i.dueDate };
      const key = keyOf(i.seq, i.dueDate);
      if (
        offsets.before !== null &&
        today >= addDays(i.dueDate, -offsets.before) &&
        today <= i.dueDate &&
        !recorded.has(`${key}|BEFORE_DUE`)
      ) {
        create.push({ ...base, kind: "BEFORE_DUE" });
      }
      if (overdueDay(i.dueDate) && !recorded.has(`${key}|AFTER_DUE`)) {
        create.push({ ...base, kind: "AFTER_DUE" });
      }
    }
  }

  const close: ReminderPlan["close"] = [];
  for (const r of existing) {
    if (!r.open) continue;
    const i = byKey.get(keyOf(r.seq, r.dueDate));
    let reason: ReminderCloseReason | null = null;
    if (cancelled) reason = "BOOKING_CANCELLED";
    else if (!i) reason = "SCHEDULE_CHANGED";
    else if (i.remainingPaise <= 0n) reason = "INSTALMENT_PAID";
    else if (r.kind === "BEFORE_DUE" && overdueDay(r.dueDate)) reason = "OVERDUE_REMINDER_CREATED";
    if (reason) close.push({ taskId: r.taskId, reason });
  }
  return { create, close };
}
