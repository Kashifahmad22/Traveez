/**
 * CRM-5-BE follow-up tasks (D-081) on real PostgreSQL: database rules (constraints, lifecycle trigger,
 * no delete or truncate), create and assignment rules, private isolation, link visibility, the
 * lifecycle and its final states, versions, IST due filters, ordering, timeline events, audit rows
 * and the foreign-organisation 404. Shared fixtures: test/db/support/crm4.ts (setupCrm3).
 */
import type { PermissionGrant } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { istDateOf, istDayStart, istNextDate } from "../../src/tasks/task-due";
import { createEmployee, login } from "./support/fixtures";
import {
  addPerson,
  API,
  call,
  g,
  insertCustomer,
  problemOf,
  setupCrm3,
  who,
  type Crm3Context,
} from "./support/crm4";
import { rawQuery } from "./support/db";

/**
 * Task people (all in SALES unless noted). Scope is per key.
 * - OWN: followups at scope own; customers at scope own (its own customers only).
 * - PEER: everything at scope all, incl. assign.
 * - BINA: an assignee at scope own (customers and enquiries visible).
 * - DUE: an assignee for the due tests (customers visible, followups own).
 * - NOVIEW: customers visible but no followups grant (cannot hold a task).
 * - NO_CUST: followups at scope all, no customers grant (cannot see customer-linked records).
 * - NO_ENQ: followups at scope all and customers, no enquiries grant.
 * - ASSIGN_DEPT: followups at scope all with assign and edit at department (its own department).
 */
const TASK_PEOPLE: Record<string, PermissionGrant[]> = {
  OWN: [
    g("customers", "view", "own"),
    g("followups", "view", "own"),
    g("followups", "create", "own"),
    g("followups", "edit", "own"),
    g("followups", "delete", "own"),
    g("enquiries", "view", "own"),
  ],
  PEER: [
    g("customers", "view", "all"),
    g("followups", "view", "all"),
    g("followups", "create", "all"),
    g("followups", "edit", "all"),
    g("followups", "delete", "all"),
    g("followups", "assign", "all"),
    g("enquiries", "view", "all"),
    g("enquiries", "create", "all"),
  ],
  BINA: [
    g("customers", "view", "all"),
    g("followups", "view", "own"),
    g("followups", "edit", "own"),
    g("enquiries", "view", "all"),
  ],
  DUE: [g("customers", "view", "all"), g("followups", "view", "own")],
  NOVIEW: [g("customers", "view", "all")],
  NO_CUST: [
    g("followups", "view", "all"),
    g("followups", "create", "all"),
    g("followups", "edit", "all"),
    g("followups", "delete", "all"),
  ],
  NO_ENQ: [
    g("customers", "view", "all"),
    g("followups", "view", "all"),
    g("followups", "create", "all"),
  ],
  ASSIGN_DEPT: [
    g("customers", "view", "all"),
    g("followups", "view", "all"),
    g("followups", "create", "department"),
    g("followups", "edit", "department"),
    g("followups", "delete", "department"),
    g("followups", "assign", "department"),
  ],
};

let ctx: Crm3Context;
let C_OWN: string; // owned by OWN
let C_PEER: string; // owned by PEER
let E_PEER: string; // enquiry of C_PEER, owned by PEER
const MISSING = "0193a9f2-6c1e-7b3a-9f00-00000000dead";
const TITLE = "Call the Sharma family about Kerala";

const API_TASKS = `${API}/tasks`;
const post = (key: string, url: string, body?: unknown) =>
  call(who(ctx, key), "post", `${API_TASKS}${url}`, body ?? {});
const patch = (key: string, id: string, body: unknown) =>
  call(who(ctx, key), "patch", `${API_TASKS}/${id}`, body);
const get = (key: string, id: string) => call(who(ctx, key), "get", `${API_TASKS}/${id}`);
const listAs = (key: string, query = "") => call(who(ctx, key), "get", `${API_TASKS}${query}`);
const versionOf = async (id: string) =>
  (await ctx.prisma.task.findUniqueOrThrow({ where: { id } })).version;
const rowOf = (id: string) => ctx.prisma.task.findUniqueOrThrow({ where: { id } });
const auditOf = (entityId: string) =>
  ctx.prisma.auditLog.findMany({ where: { entityId }, orderBy: { id: "asc" } });
const eventsOf = (taskId: string) =>
  ctx.prisma.activityEvent.findMany({
    where: { entityType: "TASK", entityId: taskId },
    orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
  });

/** Creates a task as `key` and returns its id (asserts 201). */
async function taskOf(key: string, body: Record<string, unknown>): Promise<string> {
  const res = await post(key, "", body);
  if (res.status !== 201)
    throw new Error(`create failed ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.id as string;
}

/** A PENDING-free helper: a task linked to C_OWN, owned by OWN. */
const followUpOwn = (extra: Record<string, unknown> = {}) =>
  taskOf("OWN", { type: "FOLLOW_UP", title: TITLE, customerId: C_OWN, ...extra });

/** 'YYYY-MM-DD' in IST plus the given IST time of day. */
const atIst = (date: string, hh: number, mm: number, ss = 0) =>
  new Date(istDayStart(date).getTime() + ((hh * 60 + mm) * 60 + ss) * 1000).toISOString();
const previousDate = (date: string) => istDateOf(new Date(istDayStart(date).getTime() - 1));

beforeAll(async () => {
  ctx = await setupCrm3(TASK_PEOPLE);
  await addPerson(ctx, "DEPT", "HOTELS", [
    g("customers", "view", "all"),
    g("followups", "view", "all"),
  ]);
  C_OWN = await insertCustomer(ctx, "OWN", "Task Customer Own");
  C_PEER = await insertCustomer(ctx, "PEER", "Task Customer Peer");
  const enq = await call(who(ctx, "PEER"), "post", `${API}/enquiries`, {
    customerId: C_PEER,
    destinations: ["Goa"],
    adults: 2,
  });
  if (enq.status !== 201) throw new Error(`enquiry failed ${enq.status}`);
  E_PEER = enq.body.id as string;
}, 120_000);

afterAll(async () => {
  await ctx?.close();
});

describe("database rules", () => {
  const base = () => ({
    organizationId: ctx.orgA,
    title: "Rule check",
    assigneeId: ctx.people.PEER?.employeeId as string,
    createdById: ctx.people.PEER?.employeeId as string,
  });

  it("a FOLLOW_UP needs a customer; an enquiry link needs the enquiry's customer", async () => {
    await expect(
      ctx.prisma.task.create({ data: { ...base(), type: "FOLLOW_UP" } }),
    ).rejects.toThrow();
    await expect(
      ctx.prisma.task.create({ data: { ...base(), type: "GENERAL", enquiryId: E_PEER } }),
    ).rejects.toThrow();
    // The composite foreign key ties the enquiry to its own customer (C_PEER), not C_OWN.
    await expect(
      ctx.prisma.task.create({
        data: { ...base(), type: "FOLLOW_UP", customerId: C_OWN, enquiryId: E_PEER },
      }),
    ).rejects.toThrow();
  });

  it("closing fields come with their status, and a task starts OPEN", async () => {
    await expect(
      ctx.prisma.task.create({ data: { ...base(), type: "GENERAL", status: "DONE" } }),
    ).rejects.toThrow();
    await expect(
      ctx.prisma.task.create({ data: { ...base(), type: "GENERAL", status: "CANCELLED" } }),
    ).rejects.toThrow();
    await expect(
      ctx.prisma.task.create({
        data: {
          ...base(),
          type: "GENERAL",
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancelledById: base().createdById,
          cancelReason: "Not needed",
        },
      }),
    ).rejects.toThrow();
  });

  it("a DONE or CANCELLED task never changes, never reopens and is never deleted or truncated", async () => {
    const id = await taskOf("PEER", { type: "GENERAL", title: "Closed later" });
    await call(who(ctx, "PEER"), "post", `${API_TASKS}/${id}/cancel`, {
      expectedVersion: 1,
      reason: "Not needed any more",
    });
    await expect(
      ctx.prisma.task.update({ where: { id }, data: { title: "Changed" } }),
    ).rejects.toThrow(/final/);
    await expect(
      ctx.prisma.task.update({
        where: { id },
        data: { status: "OPEN", cancelledAt: null, cancelledById: null, cancelReason: null },
      }),
    ).rejects.toThrow();
    await expect(ctx.prisma.task.delete({ where: { id } })).rejects.toThrow(/cannot be deleted/);
    // FIN-003 added a foreign key to Task (PaymentReminder): PostgreSQL then refuses the TRUNCATE before the
    // trigger runs. Either refusal keeps the audit trail whole.
    await expect(rawQuery('TRUNCATE "Task"')).rejects.toThrow(
      /cannot be truncated|cannot truncate a table referenced/,
    );
    expect((await rowOf(id)).status).toBe("CANCELLED");
  });

  it("an OPEN task keeps its links and creator", async () => {
    const id = await taskOf("PEER", { type: "GENERAL", title: "Link check", customerId: C_PEER });
    await expect(
      ctx.prisma.task.update({ where: { id }, data: { customerId: C_OWN } }),
    ).rejects.toThrow(/never change/);
    await expect(
      ctx.prisma.task.update({
        where: { id },
        data: { createdById: ctx.people.OWN?.employeeId as string },
      }),
    ).rejects.toThrow(/never change/);
  });
});

describe("create and assignment", () => {
  it("OWN creates a follow-up for its own customer: assigned to itself, customer visible, actions by its keys", async () => {
    const res = await post("OWN", "", {
      type: "FOLLOW_UP",
      title: TITLE,
      customerId: C_OWN,
      details: "Ask about the Kerala dates",
      dueAt: atIst(istNextDate(istDateOf(new Date())), 10, 0),
    });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("OPEN");
    expect(res.body.version).toBe(1);
    expect(res.body.assignee.employeeId).toBe(ctx.people.OWN?.employeeId);
    expect(res.body.createdBy.employeeId).toBe(ctx.people.OWN?.employeeId);
    expect(res.body.customer).toEqual({ id: C_OWN, displayName: "Task Customer Own" });
    // edit and complete (followups.edit), cancel (followups.delete); no reassign (no followups.assign).
    expect(res.body.allowedActions).toEqual(["edit", "complete", "cancel"]);
    const row = await rowOf(res.body.id);
    expect(row.departmentId).toBe(ctx.people.OWN?.departmentId);
  });

  it("creating for a colleague without followups.assign is 403 naming the key", async () => {
    const res = await post("OWN", "", {
      type: "FOLLOW_UP",
      title: TITLE,
      customerId: C_OWN,
      assigneeId: ctx.people.BINA?.employeeId,
    });
    expect(res.status).toBe(403);
    expect(res.body.requiredPermission).toBe("followups.assign");
  });

  it("PEER assigns to BINA (who sees the customer): created, reassignable by PEER", async () => {
    const res = await post("PEER", "", {
      type: "FOLLOW_UP",
      title: TITLE,
      customerId: C_PEER,
      assigneeId: ctx.people.BINA?.employeeId,
    });
    expect(res.status).toBe(201);
    expect(res.body.assignee.employeeId).toBe(ctx.people.BINA?.employeeId);
    expect(res.body.createdBy.employeeId).toBe(ctx.people.PEER?.employeeId);
    expect(res.body.allowedActions).toEqual(["edit", "complete", "cancel", "reassign"]);
    // BINA holds followups.view and edit at own: edit and complete, but no cancel and no reassign.
    const seenByBina = await get("BINA", res.body.id);
    expect(seenByBina.status).toBe(200);
    expect(seenByBina.body.allowedActions).toEqual(["edit", "complete"]);
  });

  it("an assignee who cannot see the linked customer, or the enquiry, is 422 assignee_cannot_see_record", async () => {
    const noCust = await post("PEER", "", {
      type: "FOLLOW_UP",
      title: TITLE,
      customerId: C_PEER,
      assigneeId: ctx.people.NO_CUST?.employeeId,
    });
    expect(noCust.status).toBe(422);
    expect(JSON.stringify(noCust.body)).toContain("assignee_cannot_see_record");

    const noEnq = await post("PEER", "", {
      type: "FOLLOW_UP",
      title: TITLE,
      enquiryId: E_PEER,
      assigneeId: ctx.people.NO_ENQ?.employeeId,
    });
    expect(noEnq.status).toBe(422);
    expect(JSON.stringify(noEnq.body)).toContain("assignee_cannot_see_record");
  });

  it("an assignee without followups.view cannot hold a task (422)", async () => {
    const res = await post("PEER", "", {
      type: "GENERAL",
      title: TITLE,
      assigneeId: ctx.people.NOVIEW?.employeeId,
    });
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).toContain("assignee_cannot_see_record");
  });

  it("below assign scope all, the assignee must be in the caller's department (404 otherwise)", async () => {
    const outside = await post("ASSIGN_DEPT", "", {
      type: "FOLLOW_UP",
      title: TITLE,
      customerId: C_PEER,
      assigneeId: ctx.people.DEPT?.employeeId,
    });
    expect(outside.status).toBe(404);
    const inside = await post("ASSIGN_DEPT", "", {
      type: "FOLLOW_UP",
      title: TITLE,
      customerId: C_PEER,
      assigneeId: ctx.people.BINA?.employeeId,
    });
    expect(inside.status).toBe(201);
    expect(inside.body.assignee.employeeId).toBe(ctx.people.BINA?.employeeId);
  });

  it("a customer or enquiry the caller cannot see is 404 as if missing; the link is never changed", async () => {
    const noCustomer = await post("OWN", "", {
      type: "FOLLOW_UP",
      title: TITLE,
      customerId: C_PEER,
    });
    const missing = await post("OWN", "", {
      type: "FOLLOW_UP",
      title: TITLE,
      customerId: MISSING,
    });
    expect(noCustomer.status).toBe(404);
    expect(problemOf(noCustomer.body)).toEqual(problemOf(missing.body));

    const noEnquiry = await post("OWN", "", { type: "FOLLOW_UP", title: TITLE, enquiryId: E_PEER });
    expect(noEnquiry.status).toBe(404);
    const noCustNoEnq = await post("NO_CUST", "", {
      type: "FOLLOW_UP",
      title: TITLE,
      enquiryId: E_PEER,
    });
    expect(noCustNoEnq.status).toBe(404);
  });

  it("an enquiry link takes the enquiry's customer", async () => {
    const id = await taskOf("PEER", { type: "FOLLOW_UP", title: TITLE, enquiryId: E_PEER });
    const row = await rowOf(id);
    expect(row.customerId).toBe(C_PEER);
    expect(row.enquiryId).toBe(E_PEER);
  });

  it("body rules: a FOLLOW_UP needs one link, and a task has at most one", async () => {
    expect((await post("OWN", "", { type: "FOLLOW_UP", title: TITLE })).status).toBe(400);
    expect(
      (
        await post("OWN", "", {
          type: "FOLLOW_UP",
          title: TITLE,
          customerId: C_OWN,
          enquiryId: E_PEER,
        })
      ).status,
    ).toBe(400);
  });

  it("assignee candidates: only ACTIVE employees with followups.view, the caller excluded, no grants shown", async () => {
    const res = await call(who(ctx, "PEER"), "get", `${API_TASKS}/assignee-candidates`);
    expect(res.status).toBe(200);
    const ids = res.body.items.map((i: { employeeId: string }) => i.employeeId);
    expect(ids).toContain(ctx.people.BINA?.employeeId);
    expect(ids).not.toContain(ctx.people.PEER?.employeeId);
    expect(ids).not.toContain(ctx.people.NOVIEW?.employeeId);
    for (const i of res.body.items)
      expect(Object.keys(i).sort()).toEqual(["departmentName", "employeeId", "name"]);
    const denied = await call(who(ctx, "OWN"), "get", `${API_TASKS}/assignee-candidates`);
    expect(denied.status).toBe(403);
  });
});

describe("private tasks (EMPLOYEE_ACCESS §7)", () => {
  let PRIVATE: string;
  beforeAll(async () => {
    PRIVATE = await taskOf("PEER", {
      type: "FOLLOW_UP",
      title: "Private follow-up about the refund",
      customerId: C_PEER,
      assigneeId: ctx.people.BINA?.employeeId,
      isPrivate: true,
    });
  });

  it("visible to its creator, its assignee and the owner only", async () => {
    expect((await get("PEER", PRIVATE)).status).toBe(200);
    expect((await get("BINA", PRIVATE)).status).toBe(200);
    expect((await call(ctx.owner, "get", `${API_TASKS}/${PRIVATE}`)).status).toBe(200);
  });

  it("another employee at scope all gets the same 404 as a missing task, and no list or action sees it", async () => {
    const hidden = await get("ASSIGN_DEPT", PRIVATE);
    const missing = await get("ASSIGN_DEPT", MISSING);
    expect(hidden.status).toBe(404);
    expect(problemOf(hidden.body)).toEqual(problemOf(missing.body));
    expect((await patch("ASSIGN_DEPT", PRIVATE, { expectedVersion: 1, title: "x" })).status).toBe(
      404,
    );
    expect(
      (await post("ASSIGN_DEPT", `/${PRIVATE}/complete`, { expectedVersion: 1, outcome: "Done" }))
        .status,
    ).toBe(404);
    const all = await listAs("ASSIGN_DEPT", "?view=all&status=OPEN&pageSize=100");
    expect(all.body.items.map((t: { id: string }) => t.id)).not.toContain(PRIVATE);
    expect((await rowOf(PRIVATE)).status).toBe("OPEN");
  });

  it("is excluded from list totals and from the timeline of other viewers", async () => {
    const before = (await listAs("ASSIGN_DEPT", "?view=all&status=OPEN")).body.total as number;
    await taskOf("PEER", {
      type: "GENERAL",
      title: "Another private one",
      isPrivate: true,
      assigneeId: ctx.people.BINA?.employeeId,
    });
    const after = (await listAs("ASSIGN_DEPT", "?view=all&status=OPEN")).body.total as number;
    expect(after).toBe(before);

    const tl = (key: string) =>
      call(
        key === "owner" ? ctx.owner : who(ctx, key),
        "get",
        `${API}/customers/${C_PEER}/timeline?limit=100`,
      );
    const taskIds = (r: { body: { items: { type: string; data: { taskId?: string } }[] } }) =>
      r.body.items.filter((i) => i.type.startsWith("task.")).map((i) => i.data.taskId);
    expect(taskIds(await tl("ASSIGN_DEPT"))).not.toContain(PRIVATE);
    expect(taskIds(await tl("PEER"))).toContain(PRIVATE);
    expect(taskIds(await tl("BINA"))).toContain(PRIVATE);
    expect(taskIds(await tl("owner"))).toContain(PRIVATE);
  });

  it("a non-owner cannot make a task private if they would lose sight of it", async () => {
    const open = await taskOf("PEER", {
      type: "GENERAL",
      title: "Make me private",
      assigneeId: ctx.people.BINA?.employeeId,
    });
    const res = await patch("ASSIGN_DEPT", open, { expectedVersion: 1, isPrivate: true });
    expect(res.status).toBe(404);
    expect((await rowOf(open)).isPrivate).toBe(false);
    const own = await patch("PEER", open, { expectedVersion: 1, isPrivate: true });
    expect(own.status).toBe(200);
    expect(own.body.isPrivate).toBe(true);
  });
});

describe("record scope and link visibility", () => {
  it("OWN (scope own) cannot read a colleague's task; the assignee can", async () => {
    const id = await taskOf("PEER", {
      type: "FOLLOW_UP",
      title: TITLE,
      customerId: C_PEER,
      assigneeId: ctx.people.BINA?.employeeId,
    });
    const hidden = await get("OWN", id);
    const missing = await get("OWN", MISSING);
    expect(hidden.status).toBe(404);
    expect(problemOf(hidden.body)).toEqual(problemOf(missing.body));
    expect((await get("BINA", id)).status).toBe(200);
  });

  it("the customer key is absent when the viewer cannot see the customer (never null)", async () => {
    // NO_CUST sees every task (scope all) but no customer: the task is visible, its customer is not.
    const id = await taskOf("PEER", {
      type: "FOLLOW_UP",
      title: TITLE,
      customerId: C_PEER,
      assigneeId: ctx.people.PEER?.employeeId,
    });
    const hidden = await get("NO_CUST", id);
    expect(hidden.status).toBe(200);
    expect(hidden.body).not.toHaveProperty("customer");
    expect(hidden.body.customerId).toBe(C_PEER);
    expect(hidden.body.allowedActions).toEqual(["edit", "complete", "cancel"]);
    const seen = await get("PEER", id);
    expect(seen.body.customer).toEqual({ id: C_PEER, displayName: "Task Customer Peer" });

    const general = await taskOf("OWN", { type: "GENERAL", title: "Unlinked" });
    const g2 = await get("OWN", general);
    expect(g2.body).not.toHaveProperty("customer");
    expect(g2.body.customerId).toBeNull();
  });
});

describe("lifecycle, versions and final states", () => {
  it("a follow-up needs an outcome to complete; a general task does not", async () => {
    const id = await followUpOwn();
    const none = await post("OWN", `/${id}/complete`, { expectedVersion: 1 });
    expect(none.status).toBe(422);
    expect(JSON.stringify(none.body)).toContain("outcome_required");
    const done = await post("OWN", `/${id}/complete`, {
      expectedVersion: 1,
      outcome: "Customer confirmed the dates",
    });
    expect(done.status).toBe(200);
    expect(done.body.status).toBe("DONE");
    expect(done.body.outcome).toBe("Customer confirmed the dates");
    expect(done.body.completedBy.employeeId).toBe(ctx.people.OWN?.employeeId);
    expect(done.body.completedAt).toEqual(expect.any(String));
    expect(done.body.version).toBe(2);
    expect(done.body.allowedActions).toEqual([]);

    const general = await taskOf("OWN", { type: "GENERAL", title: "Pack the brochures" });
    const ok = await post("OWN", `/${general}/complete`, { expectedVersion: 1 });
    expect(ok.status).toBe(200);
    expect(ok.body.outcome).toBeNull();
  });

  it("a DONE task refuses edit, complete, cancel and reassign with 422 task_closed", async () => {
    const id = await taskOf("OWN", { type: "GENERAL", title: "Closed already" });
    await post("OWN", `/${id}/complete`, { expectedVersion: 1 });
    const results = [
      await patch("OWN", id, { expectedVersion: 2, title: "Changed" }),
      await post("OWN", `/${id}/complete`, { expectedVersion: 2 }),
      await post("PEER", `/${id}/cancel`, { expectedVersion: 2, reason: "Too late now" }),
      await post("PEER", `/${id}/assignee`, {
        expectedVersion: 2,
        assigneeId: ctx.people.BINA?.employeeId,
      }),
    ];
    for (const r of results) {
      expect(r.status).toBe(422);
      expect(JSON.stringify(r.body)).toContain("task_closed");
    }
    expect((await rowOf(id)).status).toBe("DONE");
  });

  it("a CANCELLED task refuses every change; cancel needs a reason of at least 5 characters", async () => {
    const id = await taskOf("OWN", { type: "GENERAL", title: "To cancel" });
    expect((await post("OWN", `/${id}/cancel`, { expectedVersion: 1, reason: "no" })).status).toBe(
      400,
    );
    const cancelled = await post("OWN", `/${id}/cancel`, {
      expectedVersion: 1,
      reason: "Customer booked elsewhere",
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe("CANCELLED");
    expect(cancelled.body.cancelReason).toBe("Customer booked elsewhere");
    expect(cancelled.body.cancelledBy.employeeId).toBe(ctx.people.OWN?.employeeId);
    const again = await post("OWN", `/${id}/complete`, { expectedVersion: 2 });
    expect(again.status).toBe(422);
    expect(JSON.stringify(again.body)).toContain("task_closed");
  });

  it("a stale expectedVersion is 409 VERSION_CONFLICT on every mutation and changes nothing", async () => {
    const id = await followUpOwn();
    const calls = [
      await patch("OWN", id, { expectedVersion: 9, title: "Stale" }),
      await post("OWN", `/${id}/complete`, { expectedVersion: 9, outcome: "Stale" }),
      await post("OWN", `/${id}/cancel`, { expectedVersion: 9, reason: "Stale reason" }),
      await post("PEER", `/${id}/assignee`, {
        expectedVersion: 9,
        assigneeId: ctx.people.BINA?.employeeId,
      }),
    ];
    for (const r of calls) {
      expect(r.status).toBe(409);
      expect(r.body.code).toBe("VERSION_CONFLICT");
    }
    expect(await versionOf(id)).toBe(1);
    expect((await rowOf(id)).title).toBe(TITLE);
  });

  it("PATCH changes title, details, dueAt and isPrivate; null clears details and due date; a no-op writes nothing", async () => {
    const id = await followUpOwn({ details: "old" });
    const empty = await patch("OWN", id, { expectedVersion: 1 });
    expect(empty.status).toBe(400);
    const changed = await patch("OWN", id, {
      expectedVersion: 1,
      title: "New title",
      details: null,
      dueAt: atIst(istDateOf(new Date()), 18, 0),
      isPrivate: true,
    });
    expect(changed.status).toBe(200);
    expect(changed.body.title).toBe("New title");
    expect(changed.body.details).toBeNull();
    expect(changed.body.isPrivate).toBe(true);
    expect(changed.body.version).toBe(2);
    const same = await patch("OWN", id, { expectedVersion: 2, title: "New title" });
    expect(same.status).toBe(200);
    expect(same.body.version).toBe(2);
    const cleared = await patch("OWN", id, { expectedVersion: 2, dueAt: null });
    expect(cleared.body.dueAt).toBeNull();
    expect(cleared.body.dueDate).toBeNull();
  });

  it("reassign: unchanged is 422, self-assignment by a non-owner is 403, a valid change moves the task and its department", async () => {
    const id = await taskOf("PEER", {
      type: "GENERAL",
      title: "Hand over",
      assigneeId: ctx.people.BINA?.employeeId,
    });
    const unchanged = await post("PEER", `/${id}/assignee`, {
      expectedVersion: 1,
      assigneeId: ctx.people.BINA?.employeeId,
    });
    expect(unchanged.status).toBe(422);
    expect(JSON.stringify(unchanged.body)).toContain("assignee_unchanged");
    const self = await post("ASSIGN_DEPT", `/${id}/assignee`, {
      expectedVersion: 1,
      assigneeId: ctx.people.ASSIGN_DEPT?.employeeId,
    });
    expect(self.status).toBe(403);
    const moved = await post("PEER", `/${id}/assignee`, {
      expectedVersion: 1,
      assigneeId: ctx.people.OWN?.employeeId,
    });
    expect(moved.status).toBe(200);
    expect(moved.body.assignee.employeeId).toBe(ctx.people.OWN?.employeeId);
    expect(moved.body.version).toBe(2);
    expect((await rowOf(id)).departmentId).toBe(ctx.people.OWN?.departmentId);
  });
});

describe("due dates in IST and ordering (D-081 (5))", () => {
  const TODAY = istDateOf(new Date());
  const YESTERDAY = previousDate(TODAY);
  const TOMORROW = istNextDate(TODAY);
  let DUE_YESTERDAY_LATE: string;
  let DUE_TODAY_START: string;
  let DUE_TODAY_LATE: string;
  let DUE_TOMORROW_START: string;
  let DUE_NONE: string;

  beforeAll(async () => {
    const for_ = (dueAt: string | undefined, title: string) =>
      taskOf("PEER", {
        type: "GENERAL",
        title,
        assigneeId: ctx.people.DUE?.employeeId,
        ...(dueAt ? { dueAt } : {}),
      });
    // Created out of order on purpose: the list must sort by dueAt, not by creation.
    DUE_TOMORROW_START = await for_(atIst(TOMORROW, 0, 0, 0), "Tomorrow at midnight");
    DUE_NONE = await for_(undefined, "No due date");
    DUE_TODAY_LATE = await for_(atIst(TODAY, 23, 59, 59), "Today 23:59:59");
    DUE_YESTERDAY_LATE = await for_(atIst(YESTERDAY, 23, 59, 59), "Yesterday 23:59:59");
    DUE_TODAY_START = await for_(atIst(TODAY, 0, 0, 0), "Today at midnight");
  });

  const idsOf = async (query: string) =>
    (await listAs("DUE", `?view=assigned&${query}&pageSize=100`)).body.items.map(
      (t: { id: string }) => t.id,
    );

  it("today is the whole IST day: 23:59:59 IST yesterday is not today, 00:00 IST tomorrow is not", async () => {
    expect(await idsOf("due=today")).toEqual([DUE_TODAY_START, DUE_TODAY_LATE]);
  });

  it("overdue is the earlier IST days; upcoming the later ones; none the tasks without a due date", async () => {
    expect(await idsOf("due=overdue")).toEqual([DUE_YESTERDAY_LATE]);
    expect(await idsOf("due=upcoming")).toEqual([DUE_TOMORROW_START]);
    expect(await idsOf("due=none")).toEqual([DUE_NONE]);
  });

  it("dueDate is the IST calendar date (00:00 IST tomorrow is tomorrow, not today in UTC)", async () => {
    const res = await get("DUE", DUE_TOMORROW_START);
    expect(res.body.dueDate).toBe(TOMORROW);
    expect(res.body.dueAt).toBe(atIst(TOMORROW, 0, 0, 0));
    const today = await get("DUE", DUE_TODAY_LATE);
    expect(today.body.dueDate).toBe(TODAY);
    expect(today.body.isOverdue).toBe(new Date(today.body.dueAt).getTime() < Date.now());
  });

  it("orders by dueAt ascending with no due date last", async () => {
    expect(await idsOf("")).toEqual([
      DUE_YESTERDAY_LATE,
      DUE_TODAY_START,
      DUE_TODAY_LATE,
      DUE_TOMORROW_START,
      DUE_NONE,
    ]);
  });

  it("defaults to OPEN tasks; a done task drops out of the default list", async () => {
    const done = DUE_TODAY_START;
    const r = await post("PEER", `/${done}/complete`, { expectedVersion: 1 });
    expect(r.status).toBe(200);
    expect(await idsOf("")).not.toContain(done);
    expect(await idsOf("status=DONE")).toContain(done);
  });
});

describe("timeline events and stored payloads (D-081 (6))", () => {
  let LINKED: string;
  beforeAll(async () => {
    LINKED = await followUpOwn({ title: "Timeline check title" });
  });

  it("writes task events with ids and codes only, and the timeline reads text from the task", async () => {
    await patch("OWN", LINKED, { expectedVersion: 1, details: "Detail text here" });
    await post("OWN", `/${LINKED}/complete`, {
      expectedVersion: 2,
      outcome: "Booked the Goa leg".padEnd(700, "x"),
    });
    const events = await eventsOf(LINKED);
    expect(events.map((e) => e.eventType)).toEqual([
      "task.created",
      "task.updated",
      "task.completed",
    ]);
    expect(events[0]?.payload).toEqual({ taskId: LINKED });
    expect(events[1]?.payload).toEqual({ taskId: LINKED, changedFields: ["details"] });
    expect(events[2]?.payload).toEqual({ taskId: LINKED });
    for (const e of events) {
      expect(e.customerId).toBe(C_OWN);
      expect(e.sensitivity).toBe("NORMAL");
      expect(JSON.stringify(e.payload)).not.toMatch(/Timeline check|Detail text|Booked the Goa/);
    }

    const tl = await call(who(ctx, "OWN"), "get", `${API}/customers/${C_OWN}/timeline?limit=100`);
    expect(tl.status).toBe(200);
    const created = tl.body.items.find(
      (i: { type: string; data: { taskId: string } }) =>
        i.type === "task.created" && i.data.taskId === LINKED,
    );
    expect(created.data).toEqual({
      taskId: LINKED,
      title: "Timeline check title",
      dueAt: null,
      assignee: { employeeId: ctx.people.OWN?.employeeId, name: "Person OWN" },
    });
    const completed = tl.body.items.find(
      (i: { type: string; data: { taskId: string } }) =>
        i.type === "task.completed" && i.data.taskId === LINKED,
    );
    expect(completed.data.outcome).toHaveLength(500);
  });

  it("a reassignment event names both employees; a cancellation carries the reason (capped at 500)", async () => {
    const id = await followUpOwn({ title: "Reassign and cancel" });
    await post("OWN", `/${id}/assignee`, {
      expectedVersion: 1,
      assigneeId: ctx.people.BINA?.employeeId,
    }).catch(() => null);
    // OWN lacks followups.assign: the reassign is refused and nothing is written.
    expect((await eventsOf(id)).map((e) => e.eventType)).toEqual(["task.created"]);
    const r2 = await post("PEER", `/${id}/assignee`, {
      expectedVersion: 1,
      assigneeId: ctx.people.BINA?.employeeId,
    });
    expect(r2.status).toBe(200);
    const reassigned = (await eventsOf(id)).find((e) => e.eventType === "task.reassigned");
    expect(reassigned?.payload).toEqual({
      taskId: id,
      fromEmployeeId: ctx.people.OWN?.employeeId,
      toEmployeeId: ctx.people.BINA?.employeeId,
    });
    await post("PEER", `/${id}/cancel`, { expectedVersion: 2, reason: "R".repeat(900) });
    const tl = await call(who(ctx, "PEER"), "get", `${API}/customers/${C_OWN}/timeline?limit=100`);
    const cancelled = tl.body.items.find(
      (i: { type: string; data: { taskId: string } }) =>
        i.type === "task.cancelled" && i.data.taskId === id,
    );
    expect(cancelled.data.reason).toHaveLength(500);
    const re = tl.body.items.find(
      (i: { type: string; data: { taskId: string } }) =>
        i.type === "task.reassigned" && i.data.taskId === id,
    );
    expect(re.data.from.employeeId).toBe(ctx.people.OWN?.employeeId);
    expect(re.data.to.employeeId).toBe(ctx.people.BINA?.employeeId);
  });

  it("a task on an enquiry also shows on the enquiry's timeline", async () => {
    const id = await taskOf("PEER", {
      type: "FOLLOW_UP",
      title: "Enquiry follow-up",
      enquiryId: E_PEER,
    });
    const tl = await call(who(ctx, "PEER"), "get", `${API}/enquiries/${E_PEER}/timeline?limit=100`);
    expect(tl.status).toBe(200);
    const hit = tl.body.items.find(
      (i: { type: string; data: { taskId: string } }) =>
        i.type === "task.created" && i.data.taskId === id,
    );
    expect(hit?.enquiryId).toBe(E_PEER);
  });

  it("a private task's events reach its assignee and creator only", async () => {
    const tl = (key: string) =>
      call(who(ctx, key), "get", `${API}/customers/${C_PEER}/timeline?limit=100`);
    const id = await taskOf("PEER", {
      type: "FOLLOW_UP",
      title: "Private timeline",
      customerId: C_PEER,
      assigneeId: ctx.people.BINA?.employeeId,
      isPrivate: true,
    });
    const hits = (r: { body: { items: { type: string; data: { taskId?: string } }[] } }) =>
      r.body.items.some((i) => i.type === "task.created" && i.data.taskId === id);
    expect(hits(await tl("BINA"))).toBe(true);
    expect(hits(await tl("PEER"))).toBe(true);
    expect(hits(await tl("ASSIGN_DEPT"))).toBe(false);
  });
});

describe("audit rows (ids and codes only)", () => {
  it("one audit row per change, with the TASK_* action and the task as entity", async () => {
    const id = await followUpOwn({ title: "Audit title text" });
    await patch("OWN", id, { expectedVersion: 1, title: "Audit title changed" });
    await post("PEER", `/${id}/assignee`, {
      expectedVersion: 2,
      assigneeId: ctx.people.BINA?.employeeId,
    });
    await post("PEER", `/${id}/cancel`, { expectedVersion: 3, reason: "Audit reason text" });
    const rows = await auditOf(id);
    expect(rows.map((r) => r.action)).toEqual([
      "TASK_CREATED",
      "TASK_UPDATED",
      "TASK_REASSIGNED",
      "TASK_CANCELLED",
    ]);
    for (const r of rows) expect(r.entityType).toBe("Task");
    expect(JSON.stringify(rows)).not.toMatch(/Audit title|Audit reason/);
    const done = await taskOf("OWN", { type: "GENERAL", title: "Audit done" });
    await post("OWN", `/${done}/complete`, { expectedVersion: 1 });
    expect((await auditOf(done)).map((r) => r.action)).toEqual(["TASK_CREATED", "TASK_COMPLETED"]);
  });
});

describe("another organisation", () => {
  it("answers every task route as missing, with no record of the other organisation", async () => {
    const id = await followUpOwn();
    const outsider = await createEmployee(ctx.prisma, ctx.orgB, {
      email: "tasks-outsider@ghar-b.test",
      name: "Outsider",
      departmentCode: "SALES",
      grants: [
        g("customers", "view", "all"),
        g("followups", "view", "all"),
        g("followups", "create", "all"),
        g("followups", "edit", "all"),
        g("followups", "delete", "all"),
        g("followups", "assign", "all"),
      ],
    });
    expect(outsider.employeeId).toBeTruthy();
    const b = await login(ctx.app, "tasks-outsider@ghar-b.test");
    const missing = await call(b, "get", `${API_TASKS}/${MISSING}`);
    const foreign = await call(b, "get", `${API_TASKS}/${id}`);
    expect(foreign.status).toBe(404);
    expect(problemOf(foreign.body)).toEqual(problemOf(missing.body));
    expect(
      (await call(b, "patch", `${API_TASKS}/${id}`, { expectedVersion: 1, title: "x" })).status,
    ).toBe(404);
    const foreignCustomer = await call(b, "post", API_TASKS, {
      type: "FOLLOW_UP",
      title: TITLE,
      customerId: C_OWN,
    });
    expect(foreignCustomer.status).toBe(404);
    expect((await rowOf(id)).title).toBe(TITLE);
  });
});
