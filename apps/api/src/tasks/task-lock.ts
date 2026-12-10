/**
 * Row lock and the final-state guard of every task mutation (CRM-5-BE, D-081 (4)). The task row is
 * locked FOR UPDATE first; its state is then read under the lock. DONE and CANCELLED tasks answer
 * 422 `task_closed` (also enforced by the database trigger `Task_guard`).
 */
import { NotFoundException } from "@nestjs/common";
import type { TaskBusinessRuleCode } from "@ghar/contracts";
import { BusinessRuleException } from "../access/exceptions";
import type { Tx } from "../db/prisma.service";
import { TASK_ROW_INCLUDE, type TaskRow } from "./task-access";

export type TaskBusinessRule = TaskBusinessRuleCode;

/** A 422 BUSINESS_RULE_VIOLATION with one field error. Codes come from the contract. */
export function taskBusinessRule(
  code: TaskBusinessRule,
  message: string,
  path = "",
): BusinessRuleException {
  return new BusinessRuleException([{ path, code, message }]);
}

/** Locks the task row and returns it (404 outside the organisation). */
export async function lockTask(tx: Tx, organizationId: string, taskId: string): Promise<TaskRow> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Task"
     WHERE "id" = ${taskId}::uuid AND "organizationId" = ${organizationId}::uuid
     FOR UPDATE`;
  if (rows.length === 0) throw new NotFoundException();
  return tx.task.findUniqueOrThrow({
    where: { id: taskId, organizationId },
    include: TASK_ROW_INCLUDE,
  });
}

/** Refuses a change to a DONE or CANCELLED task. */
export function assertOpen(row: { status: string }): void {
  if (row.status !== "OPEN") {
    throw taskBusinessRule(
      "task_closed",
      "A done or cancelled task cannot change; create a new task",
    );
  }
}
