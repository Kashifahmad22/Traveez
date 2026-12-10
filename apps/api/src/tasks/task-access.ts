/**
 * Record scope and privacy of tasks (CRM-5-BE, D-081 (2); EMPLOYEE_ACCESS §4.3 and §7).
 *
 * The people of a task are its assignee and its creator: `own` = the caller is one of them;
 * `assigned` adds nothing (tasks have no ResourceAssignment, so it equals `own`); `department` also
 * covers tasks whose departmentId (the assignee's primary department at assignment) is one of the
 * caller's; `all` = the organisation. A PRIVATE task is visible only to its creator, its assignee and
 * the organisation owner, whatever the scope. Missing, foreign-organisation, out-of-scope and private
 * tasks are one 404 (TaskAccessService.loadScoped).
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { type PermissionKey } from "@ghar/contracts";
import { scopeFilter, type Principal } from "../access/access-core";
import { PrismaService } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";

/** The fields record scope and privacy are decided on. */
export interface TaskScopeFields {
  organizationId: string;
  assigneeId: string;
  /** Null for a payment reminder (the server created it). */
  createdById: string | null;
  departmentId: string | null;
  isPrivate: boolean;
}

/** Organisation and privacy: every task read or count goes through this filter. */
export function taskVisibilityWhere(p: Principal): Prisma.TaskWhereInput {
  const org: Prisma.TaskWhereInput = { organizationId: p.organizationId };
  if (p.isOwner) return org;
  return {
    AND: [
      org,
      {
        OR: [{ isPrivate: false }, { assigneeId: p.employeeId }, { createdById: p.employeeId }],
      },
    ],
  };
}

/**
 * Record scope of `key` only, as one Prisma filter. Privacy is a separate filter (taskVisibilityWhere)
 * and must be ANDed with this one by the caller.
 */
export function taskScopeWhere(p: Principal, key: PermissionKey): Prisma.TaskWhereInput {
  const f = scopeFilter(p, key);
  if (f.kind === "none") return { id: { in: [] } };
  if (f.kind === "all") return { organizationId: p.organizationId };
  const or: Prisma.TaskWhereInput[] = [{ assigneeId: f.employeeId }, { createdById: f.employeeId }];
  if (f.departmentIds.length > 0) or.push({ departmentId: { in: [...f.departmentIds] } });
  return { AND: [{ organizationId: p.organizationId }, { OR: or }] };
}

/** In-memory twin of taskScopeWhere for one task (organisation, scope and privacy). */
export function taskInScope(p: Principal, key: PermissionKey, t: TaskScopeFields): boolean {
  if (t.organizationId !== p.organizationId) return false;
  if (t.isPrivate && !isPrivateAudience(p, t)) return false;
  const f = scopeFilter(p, key);
  if (f.kind === "all") return true;
  if (f.kind === "none") return false;
  if (t.assigneeId === f.employeeId || t.createdById === f.employeeId) return true;
  return t.departmentId !== null && f.departmentIds.includes(t.departmentId);
}

/** Creator, assignee or organisation owner: the people a PRIVATE task is shown to. */
export function isPrivateAudience(
  p: Principal,
  t: Pick<TaskScopeFields, "assigneeId" | "createdById">,
): boolean {
  return p.isOwner || t.assigneeId === p.employeeId || t.createdById === p.employeeId;
}

/** Row-level twin used by PATCH: may the caller still see the task after a change? */
export function taskVisibleAfter(p: Principal, t: TaskScopeFields): boolean {
  return t.organizationId === p.organizationId && (!t.isPrivate || isPrivateAudience(p, t));
}

/** Task row include for the view (the customer appears only when the viewer may see it). */
export const TASK_ROW_INCLUDE = {
  customer: { select: { id: true, displayName: true } },
  assignee: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
  completedBy: { select: { id: true, name: true } },
  cancelledBy: { select: { id: true, name: true } },
  /** Payment reminders only; shown to a viewer who may see the booking (taskViewOf). */
  booking: { select: { id: true, number: true } },
} satisfies Prisma.TaskInclude;

export type TaskRow = Prisma.TaskGetPayload<{ include: typeof TASK_ROW_INCLUDE }>;

@Injectable()
export class TaskAccessService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /**
   * Loads one task the caller may act on with `key` (scope and privacy in one query); otherwise 404.
   */
  async loadScoped(p: Principal, key: PermissionKey, id: string): Promise<TaskRow> {
    const row = await this.prisma.task.findFirst({
      where: { AND: [taskVisibilityWhere(p), taskScopeWhere(p, key), { id }] },
      include: TASK_ROW_INCLUDE,
    });
    if (!row) throw new NotFoundException();
    return row;
  }

  /**
   * The subset of `ids` inside the caller's `key` record scope (timeline relatedVisible). Privacy is
   * not applied here: the timeline policy gates private tasks through privateTo.
   */
  async visibleIds(p: Principal, key: PermissionKey, ids: readonly string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.prisma.task.findMany({
      where: { AND: [taskScopeWhere(p, key), { id: { in: [...ids] } }] },
      select: { id: true },
    });
    return new Set(rows.map((r) => r.id));
  }
}
