import {
  bookingScheduleSchema,
  dueInstalmentsPageSchema,
  type BookingSchedule,
  type CurrentSchedule,
  type DueInstalmentItem,
  type DueInstalmentsPage,
  type ScheduleRevision,
} from "@ghar/contracts";
import { uid } from "./admin-fixtures";
import { BOOKING_NUMBER, BOOKING_ONE } from "./booking-fixtures";
import { IDS } from "./fixtures";

/**
 * FIN-002 schedule fixtures. Built through the contract schemas, so a fixture that drifts from
 * packages/contracts/src/schedules.ts fails here first. The figures match the server's derivation for the
 * default payments (net received ₹7,000.00 applied in due date order), but the UI never checks that.
 */
export const SCHEDULE_TODAY = "2026-12-10";
export const SCHEDULE_TEST_TIME = "2026-12-09T06:00:00.000Z";
/** Booking total of the default fixture: ₹12,000.00. */
export const SCHEDULE_TOTAL_PAISE = "1200000";
export const SCHEDULE_BY = { employeeId: IDS.employee, name: "Asha Verma" };
export const DUE_CUSTOMER = "Meera Iyer";
export const SCHEDULE_BOOKING_ID = BOOKING_ONE;

export const REVISION_ONE_REASON = null;
export const REVISION_TWO_REASON = "Customer split the balance into two";

/** The first schedule (revision 1): two instalments that add up to the total. */
export function revisionOne(overrides: Partial<ScheduleRevision> = {}): ScheduleRevision {
  return {
    revision: 1,
    reason: REVISION_ONE_REASON,
    createdBy: SCHEDULE_BY,
    createdAt: "2026-12-01T05:00:00.000Z",
    instalments: [
      { seq: 1, label: "Advance", dueDate: "2026-12-05", amountPaise: "600000" },
      { seq: 2, label: "Balance", dueDate: "2026-12-20", amountPaise: "600000" },
    ],
    ...overrides,
  };
}

/** Revision 2: PAID, PARTIALLY_PAID (overdue) and UNPAID rows, derived as the server would with ₹7,000.00 received. */
export function currentRevision(overrides: Partial<CurrentSchedule> = {}): CurrentSchedule {
  return {
    revision: 2,
    reason: REVISION_TWO_REASON,
    createdBy: SCHEDULE_BY,
    createdAt: "2026-12-08T05:00:00.000Z",
    instalments: [
      {
        seq: 1,
        label: "Advance",
        dueDate: "2026-12-05",
        amountPaise: "400000",
        coveredPaise: "400000",
        remainingPaise: "0",
        state: "PAID",
        isOverdue: false,
      },
      {
        seq: 2,
        label: "Second",
        dueDate: "2026-12-08",
        amountPaise: "500000",
        coveredPaise: "300000",
        remainingPaise: "200000",
        state: "PARTIALLY_PAID",
        isOverdue: true,
      },
      {
        seq: 3,
        label: "Final",
        dueDate: "2026-12-25",
        amountPaise: "300000",
        coveredPaise: "0",
        remainingPaise: "300000",
        state: "UNPAID",
        isOverdue: false,
      },
    ],
    overduePaise: "200000",
    nextDue: { seq: 2, label: "Second", dueDate: "2026-12-08", remainingPaise: "200000" },
    ...overrides,
  };
}

/** Revision 2 as a plain history entry (instalments as entered, no coverage). */
export function revisionTwo(): ScheduleRevision {
  const current = currentRevision();
  return {
    revision: current.revision,
    reason: current.reason,
    createdBy: current.createdBy,
    createdAt: current.createdAt,
    instalments: current.instalments.map(({ seq, label, dueDate, amountPaise }) => ({
      seq,
      label,
      dueDate,
      amountPaise,
    })),
  };
}

/** Default schedule: current revision 2 with revision 1 in history; finance may edit. */
export function bookingSchedule(overrides: Partial<BookingSchedule> = {}): BookingSchedule {
  return bookingScheduleSchema.parse({
    bookingId: SCHEDULE_BOOKING_ID,
    bookingNumber: BOOKING_NUMBER,
    bookingStatus: "CONFIRMED",
    today: SCHEDULE_TODAY,
    totalPaise: SCHEDULE_TOTAL_PAISE,
    netReceivedPaise: "700000",
    current: currentRevision(),
    history: [revisionTwo(), revisionOne()],
    canEdit: true,
    ...overrides,
  });
}

/** A booking with no schedule yet. */
export function unscheduledBooking(overrides: Partial<BookingSchedule> = {}): BookingSchedule {
  return bookingSchedule({
    current: null,
    history: [],
    netReceivedPaise: "0",
    ...overrides,
  });
}

export function dueItem(overrides: Partial<DueInstalmentItem> = {}): DueInstalmentItem {
  return {
    bookingId: SCHEDULE_BOOKING_ID,
    bookingNumber: BOOKING_NUMBER,
    customerName: DUE_CUSTOMER,
    seq: 2,
    label: "Second",
    dueDate: "2026-12-08",
    amountPaise: "500000",
    remainingPaise: "200000",
    state: "PARTIALLY_PAID",
    daysOverdue: 2,
    ...overrides,
  };
}

export const DUE_BOOKING_TWO = uid(0x8802);

export function duePage(
  items: DueInstalmentItem[] = [dueItem()],
  nextCursor: string | null = null,
): DueInstalmentsPage {
  return dueInstalmentsPageSchema.parse({ today: SCHEDULE_TODAY, items, nextCursor });
}
