import { paymentReminderTitle, type Task, type TaskStatus } from "@ghar/contracts";
import { IDS } from "./fixtures";
import { uid } from "./admin-fixtures";
import { BOOKING_NUMBER, BOOKING_ONE } from "./booking-fixtures";
import { CUSTOMER_ONE } from "./customer-fixtures";

/** Contract-valid CRM-5 records. Ids are RFC 9562 v7 UUIDs, as the schemas require. */
export const TASK_ONE = uid(600);
export const TASK_TWO = uid(601);
export const TASK_THREE = uid(602);
export const ENQUIRY_FOR_TASK = uid(603);
export const ASSIGNEE_RIYA = uid(10);

const ME = { employeeId: IDS.employee, name: "Asha Verma" };
/** Another employee, as an assignee reference inside a task. */
export const RIYA_REF = { employeeId: ASSIGNEE_RIYA, name: "Riya Sharma" };

/** One task as the API serves it. Defaults: an open follow-up on a customer, due 11 Dec 2026 10:00 IST. */
export function task(overrides: Partial<Task> = {}): Task {
  return {
    id: TASK_ONE,
    type: "FOLLOW_UP",
    title: "Call Meera about dates",
    details: null,
    dueAt: "2026-12-11T04:30:00.000Z",
    dueDate: "2026-12-11",
    isOverdue: false,
    isPrivate: false,
    status: "OPEN",
    customerId: CUSTOMER_ONE,
    enquiryId: null,
    bookingId: null,
    customer: { id: CUSTOMER_ONE, displayName: "Meera Kapoor" },
    assignee: ME,
    createdBy: ME,
    createdAt: "2026-12-10T05:00:00.000Z",
    updatedAt: "2026-12-10T05:00:00.000Z",
    outcome: null,
    completedAt: null,
    completedBy: null,
    cancelledAt: null,
    cancelledBy: null,
    cancelReason: null,
    version: 1,
    allowedActions: ["edit", "complete", "cancel", "reassign"],
    ...overrides,
  };
}

/**
 * A server-created payment reminder (D-082): linked to a booking and its customer, no creator, not editable.
 * The title is built by the contract helper, so it carries the instalment label, date and booking number only.
 */
export function reminderTask(overrides: Partial<Task> = {}): Task {
  return task({
    id: TASK_THREE,
    type: "PAYMENT_REMINDER",
    title: paymentReminderTitle("BEFORE_DUE", "Balance", "2026-12-11", BOOKING_NUMBER),
    details: null,
    customerId: CUSTOMER_ONE,
    enquiryId: null,
    bookingId: BOOKING_ONE,
    customer: { id: CUSTOMER_ONE, displayName: "Meera Kapoor" },
    booking: { id: BOOKING_ONE, number: BOOKING_NUMBER },
    createdBy: null,
    allowedActions: ["complete", "cancel", "reassign"],
    ...overrides,
  });
}

/** A finished task (DONE or CANCELLED) with no further actions. */
export function closedTask(
  status: Exclude<TaskStatus, "OPEN">,
  overrides: Partial<Task> = {},
): Task {
  return task({
    status,
    allowedActions: [],
    completedAt: status === "DONE" ? "2026-12-10T06:00:00.000Z" : null,
    cancelledAt: status === "CANCELLED" ? "2026-12-10T06:00:00.000Z" : null,
    ...overrides,
  });
}

export function taskPage(items: Task[], total = items.length, page = 1) {
  return { items, page, pageSize: 25, total };
}
