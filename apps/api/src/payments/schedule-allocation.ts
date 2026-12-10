/**
 * Instalment coverage (FIN-002, D-080). Pure; bigint paise only. Payments are never allocated by hand:
 * the booking's net received money (D-079, collection.ts) is applied to the current schedule revision's
 * instalments in order of (dueDate, seq). packages/contracts/src/schedules.ts documents the rules:
 *   coveredPaise   = min(amountPaise, money left after the earlier instalments)
 *   remainingPaise = amountPaise − coveredPaise
 *   state          = PAID | PARTIALLY_PAID | UNPAID
 *   isOverdue      = remaining > 0 and dueDate < today (Asia/Kolkata), never on a CANCELLED booking
 * Input that breaks the invariants (non-positive amounts, negative money, money above the schedule
 * total) throws: it can only come from corrupt data.
 */
import type { BookingStatus, CurrentSchedule, InstalmentView } from "@ghar/contracts";

export interface ScheduleLine {
  seq: number;
  label: string;
  dueDate: string; // YYYY-MM-DD
  amountPaise: bigint;
}

export type ScheduleCoverage = Pick<CurrentSchedule, "instalments" | "overduePaise" | "nextDue">;

export function allocateSchedule(
  lines: readonly ScheduleLine[],
  netReceivedPaise: bigint,
  today: string,
  bookingStatus: BookingStatus,
): ScheduleCoverage {
  if (netReceivedPaise < 0n) throw new Error("schedule invariant: negative net received");
  const ordered = [...lines].sort((a, b) =>
    a.dueDate === b.dueDate ? a.seq - b.seq : a.dueDate < b.dueDate ? -1 : 1,
  );
  let left = netReceivedPaise;
  let overdue = 0n;
  let nextDue: ScheduleCoverage["nextDue"] = null;
  const cancelled = bookingStatus === "CANCELLED";
  const instalments: InstalmentView[] = ordered.map((l) => {
    if (l.amountPaise <= 0n) throw new Error("schedule invariant: non-positive instalment");
    const covered = left < l.amountPaise ? left : l.amountPaise;
    left -= covered;
    const remaining = l.amountPaise - covered;
    const isOverdue = !cancelled && remaining > 0n && l.dueDate < today;
    if (isOverdue) overdue += remaining;
    if (!cancelled && remaining > 0n && nextDue === null) {
      nextDue = {
        seq: l.seq,
        label: l.label,
        dueDate: l.dueDate,
        remainingPaise: remaining.toString(),
      };
    }
    return {
      seq: l.seq,
      label: l.label,
      dueDate: l.dueDate,
      amountPaise: l.amountPaise.toString(),
      coveredPaise: covered.toString(),
      remainingPaise: remaining.toString(),
      state: remaining === 0n ? "PAID" : covered > 0n ? "PARTIALLY_PAID" : "UNPAID",
      isOverdue,
    };
  });
  if (left > 0n) throw new Error("schedule invariant: net received exceeds the schedule total");
  return { instalments, overduePaise: overdue.toString(), nextDue };
}

/** Whole days from dueDate to today (both YYYY-MM-DD); 0 when not yet past due. */
export function daysOverdue(dueDate: string, today: string): number {
  const days = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86_400_000;
  return days > 0 ? days : 0;
}
