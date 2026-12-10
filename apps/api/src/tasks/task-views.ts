/**
 * The task view of the contract (taskSchema) for one caller (CRM-5-BE, D-081). Serialised here and
 * nowhere else: `dueDate` and `isOverdue` are computed on the server, `allowedActions` follow the
 * caller's keys, scope and the OPEN state, and `customer` is present only when the caller may see
 * that customer (never null, never a stub).
 */
import type { Task, TaskAllowedAction } from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { isOverdueAt, istDateOf } from "./task-due";
import { taskInScope, type TaskRow } from "./task-access";

const ref = (e: { id: string; name: string }) => ({ employeeId: e.id, name: e.name });

/**
 * The actions the caller may take on `row` right now (keys, record scope and OPEN). A payment reminder is
 * system-managed (D-082 (4)): no "edit"; it can be completed, cancelled and reassigned like any task.
 */
export function allowedActionsOf(p: Principal, row: TaskRow): TaskAllowedAction[] {
  if (row.status !== "OPEN") return [];
  const actions: TaskAllowedAction[] = [];
  if (taskInScope(p, "followups.edit", row)) {
    if (row.type !== "PAYMENT_REMINDER") actions.push("edit");
    actions.push("complete");
  }
  if (taskInScope(p, "followups.delete", row)) actions.push("cancel");
  if (taskInScope(p, "followups.assign", row)) actions.push("reassign");
  return actions;
}

/**
 * The view of one task. `customerVisible` says whether the caller may see the linked customer
 * (CustomerAccessService, batch-computed by the service); it is false when nothing is linked.
 */
export function taskViewOf(
  p: Principal,
  row: TaskRow,
  customerVisible: boolean,
  bookingVisible = false,
  now: Date = new Date(),
): Task {
  const customer =
    row.customer !== null && customerVisible
      ? { customer: { id: row.customer.id, displayName: row.customer.displayName } }
      : {};
  const booking =
    row.booking !== null && bookingVisible
      ? { booking: { id: row.booking.id, number: row.booking.number } }
      : {};
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    details: row.details,
    dueAt: row.dueAt?.toISOString() ?? null,
    dueDate: row.dueAt ? istDateOf(row.dueAt) : null,
    isOverdue: isOverdueAt(row.status, row.dueAt, now),
    isPrivate: row.isPrivate,
    status: row.status,
    customerId: row.customerId,
    enquiryId: row.enquiryId,
    bookingId: row.bookingId,
    ...customer,
    ...booking,
    assignee: ref(row.assignee),
    createdBy: row.createdBy ? ref(row.createdBy) : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    outcome: row.outcome,
    completedAt: row.completedAt?.toISOString() ?? null,
    completedBy: row.completedBy ? ref(row.completedBy) : null,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    cancelledBy: row.cancelledBy ? ref(row.cancelledBy) : null,
    cancelReason: row.cancelReason,
    version: row.version,
    allowedActions: allowedActionsOf(p, row),
  };
}
