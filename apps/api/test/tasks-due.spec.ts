/**
 * CRM-5-BE pure rules (D-081): IST due dates, the due filters, isOverdue, and the scope and privacy of
 * tasks. Worked examples use fixed instants around IST midnight (IST = UTC+05:30, no daylight saving).
 */
import type { PermissionKey, Scope } from "@ghar/contracts";
import { describe, expect, it } from "vitest";
import type { Principal } from "../src/access/access-core";
import { istDateOf, istDayStart, istNextDate, dueWhere, isOverdueAt } from "../src/tasks/task-due";
import { isPrivateAudience, taskInScope, taskVisibleAfter } from "../src/tasks/task-access";

const at = (iso: string) => new Date(iso);

describe("IST calendar dates (worked examples)", () => {
  it("23:59:59 IST on 10 Dec is still 10 Dec", () => {
    // 18:29:59 UTC = 23:59:59 IST
    expect(istDateOf(at("2026-12-10T18:29:59.000Z"))).toBe("2026-12-10");
  });

  it("00:00:00 IST on 11 Dec is 11 Dec (the UTC date would still say 10 Dec)", () => {
    expect(istDateOf(at("2026-12-10T18:30:00.000Z"))).toBe("2026-12-11");
  });

  it("an IST day starts at 18:30 UTC of the previous day", () => {
    expect(istDayStart("2026-12-11").toISOString()).toBe("2026-12-10T18:30:00.000Z");
  });

  it("the next IST date crosses the year boundary", () => {
    expect(istNextDate("2026-12-31")).toBe("2027-01-01");
    expect(istNextDate("2027-02-28")).toBe("2027-03-01");
  });
});

describe("due filters on OPEN tasks (IST day windows, D-081 (5))", () => {
  const TODAY = "2026-12-10";
  const start = istDayStart(TODAY).toISOString();
  const end = istDayStart("2026-12-11").toISOString();

  it("today: the whole IST day, including times already passed", () => {
    expect(dueWhere("today", TODAY)).toEqual({
      dueAt: { gte: new Date(start), lt: new Date(end) },
    });
  });

  it("overdue: earlier IST days only (a time earlier today is 'today', not 'overdue')", () => {
    expect(dueWhere("overdue", TODAY)).toEqual({ dueAt: { lt: new Date(start) } });
  });

  it("upcoming: IST days after today", () => {
    expect(dueWhere("upcoming", TODAY)).toEqual({ dueAt: { gte: new Date(end) } });
  });

  it("none: no due date", () => {
    expect(dueWhere("none", TODAY)).toEqual({ dueAt: null });
  });
});

describe("isOverdue", () => {
  const now = at("2026-12-10T12:00:00.000Z");
  it("an OPEN task due before now is overdue", () => {
    expect(isOverdueAt("OPEN", at("2026-12-10T11:59:59.000Z"), now)).toBe(true);
  });
  it("a due time equal to now, a future due time, a closed task or no due date are not overdue", () => {
    expect(isOverdueAt("OPEN", now, now)).toBe(false);
    expect(isOverdueAt("OPEN", at("2026-12-10T12:00:01.000Z"), now)).toBe(false);
    expect(isOverdueAt("DONE", at("2026-12-01T00:00:00.000Z"), now)).toBe(false);
    expect(isOverdueAt("CANCELLED", at("2026-12-01T00:00:00.000Z"), now)).toBe(false);
    expect(isOverdueAt("OPEN", null, now)).toBe(false);
  });
});

function principal(over: Partial<Principal> = {}): Principal {
  return {
    userId: "u-me",
    employeeId: "me",
    organizationId: "org",
    isOwner: false,
    departmentIds: ["dept-sales"],
    grants: new Map<PermissionKey, Scope>([["followups.view", "all"]]),
    sensitive: new Set(),
    maxDiscountBps: 0,
    permissionsVersion: 1,
    ...over,
  };
}

const TASK = {
  organizationId: "org",
  assigneeId: "bina",
  createdById: "asha",
  departmentId: "dept-hotels",
  isPrivate: false,
};

describe("task record scope and privacy (EMPLOYEE_ACCESS §4.3, §7)", () => {
  it("scope all sees a colleague's non-private task", () => {
    expect(taskInScope(principal(), "followups.view", TASK)).toBe(true);
  });

  it("a PRIVATE task is hidden from a colleague even at scope all", () => {
    expect(taskInScope(principal(), "followups.view", { ...TASK, isPrivate: true })).toBe(false);
  });

  it("creator, assignee and owner see a PRIVATE task", () => {
    const priv = { ...TASK, isPrivate: true };
    expect(taskInScope(principal({ employeeId: "bina" }), "followups.view", priv)).toBe(true);
    expect(taskInScope(principal({ employeeId: "asha" }), "followups.view", priv)).toBe(true);
    expect(
      taskInScope(principal({ isOwner: true, grants: new Map() }), "followups.view", priv),
    ).toBe(true);
    expect(isPrivateAudience(principal({ employeeId: "me" }), TASK)).toBe(false);
  });

  it("scope own covers creator and assignee only; department adds the caller's departments", () => {
    const own = principal({ grants: new Map([["followups.view", "own"]]) });
    expect(taskInScope(own, "followups.view", TASK)).toBe(false);
    expect(
      taskInScope(
        principal({ employeeId: "asha", grants: new Map([["followups.view", "own"]]) }),
        "followups.view",
        TASK,
      ),
    ).toBe(true);
    const dept = principal({
      departmentIds: ["dept-hotels"],
      grants: new Map([["followups.view", "department"]]),
    });
    expect(taskInScope(dept, "followups.view", TASK)).toBe(true);
  });

  it("another organisation's task is never in scope", () => {
    expect(taskInScope(principal(), "followups.view", { ...TASK, organizationId: "other" })).toBe(
      false,
    );
  });

  it("a change that would hide the task from the caller is refused (taskVisibleAfter)", () => {
    const colleague = principal({ employeeId: "me" });
    expect(taskVisibleAfter(colleague, { ...TASK, isPrivate: false })).toBe(true);
    expect(taskVisibleAfter(colleague, { ...TASK, isPrivate: true })).toBe(false);
    expect(taskVisibleAfter(principal({ employeeId: "asha" }), { ...TASK, isPrivate: true })).toBe(
      true,
    );
  });
});
