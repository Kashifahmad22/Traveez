/**
 * Period and snapshot boundaries of the employee performance report (ANL-001, D-097). Every calendar
 * question is decided in Asia/Kolkata: the period runs from 00:00 IST of `from` up to (excluding) 00:00
 * IST of the day after `to`; `asOf` is today in IST. Pure functions, unit-tested in
 * test/reports-performance.spec.ts.
 */
import { istDateOf, istDayStart, istNextDate } from "../tasks/task-due";

export interface PerformanceWindow {
  from: string;
  to: string;
  asOf: string;
  /** Inclusive start of the period: 00:00 IST of `from`. */
  start: Date;
  /** Exclusive end of the period: 00:00 IST of the day after `to`. */
  end: Date;
  /** Start of `asOf` (IST): an open task due before it is overdue. */
  overdueBefore: Date;
}

export function performanceWindow(from: string, to: string, now: Date): PerformanceWindow {
  const asOf = istDateOf(now);
  return {
    from,
    to,
    asOf,
    start: istDayStart(from),
    end: istDayStart(istNextDate(to)),
    overdueBefore: istDayStart(asOf),
  };
}
