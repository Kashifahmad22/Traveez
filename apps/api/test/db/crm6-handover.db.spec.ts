/**
 * CRM-6 leaver handover (D-083, EMPLOYEE_ACCESS §9) on real PostgreSQL: the preview, every 403 / 404 / 422
 * rule, the all-or-nothing transaction (a task the target cannot see rolls everything back), moved records
 * versioned and audited with the reason and on the timeline, private tasks that stay private, archived and
 * closed records, and "moved 0".
 */
import { crmHandoverPreviewSchema, crmHandoverResultSchema } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser } from "./support/http";
import { API, call, problemOf, setupCrm3, type Crm3Context } from "./support/crm4";
import {
  addCrm6Person,
  apiCustomer,
  apiEnquiry,
  apiOwner,
  apiTask,
  CRM6_PEOPLE,
  deactivate,
  ownerOf,
  rowOf,
} from "./support/crm6";

let ctx: Crm3Context;
const MISSING = "0193a9f2-6c1e-7b3a-9f00-00000000dead";
const HANDOVER_REASON = "Leaver handover for the CRM-6 spec";

const who = (key: string): Browser => {
  const b = ctx.browsers[key];
  if (!b) throw new Error(`no browser ${key}`);
  return b;
};
const id = (key: string): string => {
  const p = ctx.people[key];
  if (!p) throw new Error(`no person ${key}`);
  return p.employeeId;
};
const handoverUrl = (employeeId: string) => `${API}/employees/${employeeId}/crm-handover`;

beforeAll(async () => {
  ctx = await setupCrm3({});
  for (const key of ["SRC", "SRC_EMPTY", "SRC_CUST", "SRC_BAD", "SRC_DENY"]) {
    await addCrm6Person(ctx, key, CRM6_PEOPLE.LEAVER);
  }
  await addCrm6Person(ctx, "T_FULL", CRM6_PEOPLE.TARGET_FULL);
  await addCrm6Person(ctx, "T_OWN", CRM6_PEOPLE.TARGET_OWN);
  await addCrm6Person(ctx, "T_NOCUST", CRM6_PEOPLE.TARGET_NO_CUSTOMERS);
  await addCrm6Person(ctx, "T_NOTASK", CRM6_PEOPLE.TARGET_NO_TASKS);
  await addCrm6Person(ctx, "T_NOENQ", CRM6_PEOPLE.TARGET_NO_ENQUIRIES);
  await addCrm6Person(ctx, "T_INACTIVE", CRM6_PEOPLE.TARGET_FULL);
  await deactivate(ctx, id("T_INACTIVE"));
  await addCrm6Person(ctx, "HAND_ALL", CRM6_PEOPLE.HANDOVER_ALL);
  await addCrm6Person(ctx, "HAND_CUST", CRM6_PEOPLE.HANDOVER_CUSTOMERS);
  await addCrm6Person(ctx, "HAND_DEPT", CRM6_PEOPLE.HANDOVER_DEPT);
  await addCrm6Person(ctx, "DIR_OWN", CRM6_PEOPLE.DIR_OWN);
  await addCrm6Person(ctx, "VIEW_ALL", CRM6_PEOPLE.VIEW_ALL);
}, 240_000);
afterAll(async () => {
  await ctx.close();
});

/** Owners of the records a handover may move, as a plain map (for "nothing changed" checks). */
async function ownership(): Promise<Record<string, string>> {
  const customers = await ctx.prisma.customer.findMany({
    where: { organizationId: ctx.orgA },
    select: { id: true, ownerId: true, version: true },
    orderBy: { id: "asc" },
  });
  const enquiries = await ctx.prisma.enquiry.findMany({
    where: { organizationId: ctx.orgA },
    select: { id: true, ownerId: true, version: true },
    orderBy: { id: "asc" },
  });
  const tasks = await ctx.prisma.task.findMany({
    where: { organizationId: ctx.orgA },
    select: { id: true, assigneeId: true, version: true },
    orderBy: { id: "asc" },
  });
  return Object.fromEntries([
    ...customers.map((c) => [`c:${c.id}`, `${c.ownerId}@${c.version}`]),
    ...enquiries.map((e) => [`e:${e.id}`, `${e.ownerId}@${e.version}`]),
    ...tasks.map((t) => [`t:${t.id}`, `${t.assigneeId}@${t.version}`]),
  ]);
}

describe("GET /employees/:id/crm-handover (preview)", () => {
  it("counts what would move, for the types the caller may move", async () => {
    const src = id("SRC_CUST");
    await apiCustomer(ctx, "Preview customer", src);
    const res = await call(who("HAND_ALL"), "get", handoverUrl(src));
    expect(res.status).toBe(200);
    const body = crmHandoverPreviewSchema.parse(res.body);
    expect(body.customers?.count).toBeGreaterThanOrEqual(1);
    expect(body.enquiries?.count).toBe(0);
    expect(body.tasks?.count).toBe(0);
  });

  it("omits the sections of the types the caller may not move", async () => {
    const res = await call(who("HAND_CUST"), "get", handoverUrl(id("SRC_CUST")));
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(["customers", "employeeId"]);
  });

  it("answers 404 for an employee outside the caller's employees.view scope, and for a missing id", async () => {
    const outside = await call(who("DIR_OWN"), "get", handoverUrl(id("SRC")));
    const missing = await call(who("DIR_OWN"), "get", handoverUrl(MISSING));
    expect(outside.status).toBe(404);
    expect(problemOf(outside.body)).toEqual(problemOf(missing.body));
  });

  it("needs employees.view (403 without it)", async () => {
    const res = await call(who("VIEW_ALL"), "get", handoverUrl(id("SRC")));
    expect(res.status).toBe(403);
    expect(res.body.requiredPermission).toBe("employees.view");
  });
});

describe("POST /employees/:id/crm-handover: refusals change nothing", () => {
  it("403 for a type whose assign key is not held at scope all (the whole request is refused)", async () => {
    const src = id("SRC_DENY");
    await apiCustomer(ctx, "Deny customer", src);
    const before = await ownership();
    const enquiries = await call(who("HAND_CUST"), "post", handoverUrl(src), {
      customers: { toEmployeeId: id("T_FULL") },
      enquiries: { toEmployeeId: id("T_FULL") },
      reason: HANDOVER_REASON,
    });
    expect(enquiries.status).toBe(403);
    expect(enquiries.body.requiredPermission).toBe("enquiries.assign");
    const dept = await call(who("HAND_DEPT"), "post", handoverUrl(src), {
      customers: { toEmployeeId: id("T_FULL") },
      reason: HANDOVER_REASON,
    });
    expect(dept.status).toBe(403);
    expect(dept.body.requiredPermission).toBe("customers.assign");
    expect(await ownership()).toEqual(before);
  });

  it("403 for a non-owner handing records over to themselves (D-050)", async () => {
    const self = id("HAND_ALL");
    const res = await call(who("HAND_ALL"), "post", handoverUrl(id("SRC_DENY")), {
      customers: { toEmployeeId: self },
      reason: HANDOVER_REASON,
    });
    expect(res.status).toBe(403);
  });

  it("404 for a source outside the caller's employees.view scope, and for a missing source", async () => {
    const outside = await call(who("DIR_OWN"), "post", handoverUrl(id("SRC_DENY")), {
      customers: { toEmployeeId: id("T_FULL") },
      reason: HANDOVER_REASON,
    });
    const missing = await call(who("HAND_ALL"), "post", handoverUrl(MISSING), {
      customers: { toEmployeeId: id("T_FULL") },
      reason: HANDOVER_REASON,
    });
    expect(outside.status).toBe(404);
    expect(problemOf(outside.body)).toEqual(problemOf(missing.body));
  });

  it("400 when no type is chosen, or the reason is too short", async () => {
    const none = await call(who("HAND_ALL"), "post", handoverUrl(id("SRC_DENY")), {
      reason: HANDOVER_REASON,
    });
    expect(none.status).toBe(400);
    const short = await call(who("HAND_ALL"), "post", handoverUrl(id("SRC_DENY")), {
      customers: { toEmployeeId: id("T_FULL") },
      reason: "no",
    });
    expect(short.status).toBe(400);
  });

  it("422 handover_target_invalid per type when the target lacks the type's view key", async () => {
    const src = id("SRC_DENY");
    const before = await ownership();
    const cases: [string, string][] = [
      ["customers", id("T_NOCUST")],
      ["enquiries", id("T_NOENQ")],
      ["tasks", id("T_NOTASK")],
    ];
    for (const [type, target] of cases) {
      const res = await call(who("HAND_ALL"), "post", handoverUrl(src), {
        [type]: { toEmployeeId: target },
        reason: HANDOVER_REASON,
      });
      expect(res.status, type).toBe(422);
      expect(res.body.fieldErrors?.[0]).toMatchObject({
        path: type,
        code: "handover_target_invalid",
      });
    }
    expect(await ownership()).toEqual(before);
  });

  it("422 handover_target_invalid for the leaver itself, an inactive, an unknown or a foreign target", async () => {
    const src = id("SRC_DENY");
    const foreignEmp = await ctx.prisma.employee.findFirstOrThrow({
      where: { organizationId: ctx.orgB },
      select: { id: true },
    });
    for (const target of [src, id("T_INACTIVE"), MISSING, foreignEmp.id]) {
      const res = await call(who("HAND_ALL"), "post", handoverUrl(src), {
        customers: { toEmployeeId: target },
        reason: HANDOVER_REASON,
      });
      expect(res.status, target).toBe(422);
      expect(res.body.fieldErrors?.[0]).toMatchObject({
        path: "customers",
        code: "handover_target_invalid",
      });
    }
  });
});

describe("POST /employees/:id/crm-handover: the handover", () => {
  let C1: string;
  let C2: string;
  let C3: string;
  let E1: string;
  let E2: string;
  let E3: string;
  let TOPEN: string;
  let TPRIVATE: string;
  let TDONE: string;
  let result: unknown;
  const src = () => id("SRC");

  beforeAll(async () => {
    const owner = await ownerOf(ctx);
    C1 = await apiCustomer(ctx, "Leaver customer one", src());
    C2 = await apiCustomer(ctx, "Leaver customer two (archived)", src());
    C3 = await apiCustomer(ctx, "Someone else's customer", owner.employeeId);
    // Archive C2 through the owner (the record stays the leaver's).
    expect(
      (
        await call(ctx.owner, "post", `${API}/customers/${C2}/archive`, {
          reason: "Archived before handover",
        })
      ).status,
    ).toBe(200);
    E1 = await apiEnquiry(ctx, C1, src());
    const otherCustomer = await apiCustomer(ctx, "Enquiry customer", owner.employeeId);
    E2 = await apiEnquiry(ctx, otherCustomer, owner.employeeId);
    await apiOwner(ctx, "enquiries", E2, src(), 1);
    // E2 is closed (LOST): closed enquiries move too.
    expect(
      (
        await call(ctx.owner, "post", `${API}/enquiries/${E2}/status`, {
          expectedVersion: 2,
          to: "LOST",
          lostReason: "PRICE",
        })
      ).status,
    ).toBe(200);
    E3 = await apiEnquiry(ctx, C1, src());
    expect(
      (
        await call(ctx.owner, "post", `${API}/enquiries/${E3}/archive`, {
          reason: "Archived enquiry",
        })
      ).status,
    ).toBe(200);

    TOPEN = await apiTask(ctx.owner, {
      title: "Leaver open task on C1",
      customerId: C1,
      assigneeId: src(),
    });
    TPRIVATE = await apiTask(ctx.owner, {
      type: "GENERAL",
      title: "Leaver private task",
      assigneeId: src(),
      isPrivate: true,
    });
    TDONE = await apiTask(ctx.owner, {
      type: "GENERAL",
      title: "Leaver finished task",
      assigneeId: src(),
    });
    expect(
      (await call(ctx.owner, "post", `${API}/tasks/${TDONE}/complete`, { expectedVersion: 1 }))
        .status,
    ).toBeLessThan(300);
  });

  it("moves every customer (archived included), enquiry (closed and archived included) and OPEN task", async () => {
    const target = id("T_FULL");
    const res = await call(who("HAND_ALL"), "post", handoverUrl(src()), {
      customers: { toEmployeeId: target },
      enquiries: { toEmployeeId: target },
      tasks: { toEmployeeId: target },
      reason: HANDOVER_REASON,
    });
    expect(res.status).toBe(200);
    result = crmHandoverResultSchema.parse(res.body);
    expect(result).toEqual({
      customers: { moved: 2 },
      enquiries: { moved: 3 },
      tasks: { moved: 2 },
    });

    const deptOfTarget = ctx.people.T_FULL?.departmentId;
    // C1 was at version 1; C2 was archived (version 2) before the handover. Each move adds one.
    for (const [cid, version] of [
      [C1, 2],
      [C2, 3],
    ] as const) {
      const row = await rowOf(ctx, "customer", cid);
      expect(row.ownerId).toBe(target);
      expect(row.departmentId).toBe(deptOfTarget);
      expect(row.version).toBe(version);
    }
    expect((await rowOf(ctx, "customer", C3)).ownerId).not.toBe(target);
    for (const eid of [E1, E2, E3]) {
      const row = await rowOf(ctx, "enquiry", eid);
      expect(row.ownerId).toBe(target);
      expect(row.version).toBeGreaterThanOrEqual(2);
    }
    expect((await ctx.prisma.enquiry.findUniqueOrThrow({ where: { id: E2 } })).status).toBe("LOST");
    expect(
      (await ctx.prisma.enquiry.findUniqueOrThrow({ where: { id: E3 } })).archivedAt,
    ).not.toBeNull();
    expect((await ctx.prisma.task.findUniqueOrThrow({ where: { id: TOPEN } })).assigneeId).toBe(
      target,
    );
    expect((await ctx.prisma.task.findUniqueOrThrow({ where: { id: TDONE } })).assigneeId).toBe(
      src(),
    );
  });

  it("keeps a moved private task private, and its new assignee now sees it", async () => {
    const task = await ctx.prisma.task.findUniqueOrThrow({ where: { id: TPRIVATE } });
    expect(task.assigneeId).toBe(id("T_FULL"));
    expect(task.isPrivate).toBe(true);
    expect((await call(who("T_FULL"), "get", `${API}/tasks/${TPRIVATE}`)).status).toBe(200);
    // A viewer that is neither creator nor assignee still cannot see it (privacy is unchanged).
    expect((await call(who("VIEW_ALL"), "get", `${API}/tasks/${TPRIVATE}`)).status).toBe(404);
  });

  it("writes one audit row per moved record, with the reason, and one handover summary", async () => {
    const rows = await ctx.prisma.auditLog.findMany({
      where: {
        organizationId: ctx.orgA,
        action: {
          in: [
            "CUSTOMER_OWNER_CHANGED",
            "ENQUIRY_OWNER_CHANGED",
            "TASK_REASSIGNED",
            "CRM_HANDOVER_COMPLETED",
          ],
        },
        reason: HANDOVER_REASON,
      },
      orderBy: { at: "asc" },
    });
    const count = (action: string) => rows.filter((r) => r.action === action).length;
    expect(count("CUSTOMER_OWNER_CHANGED")).toBe(2);
    expect(count("ENQUIRY_OWNER_CHANGED")).toBe(3);
    expect(count("TASK_REASSIGNED")).toBe(2);
    expect(count("CRM_HANDOVER_COMPLETED")).toBe(1);
    const summary = rows.find((r) => r.action === "CRM_HANDOVER_COMPLETED");
    expect(summary?.entityType).toBe("Employee");
    expect(summary?.entityId).toBe(src());
    expect(summary?.after).toEqual({
      customers: { toEmployeeId: id("T_FULL"), moved: 2 },
      enquiries: { toEmployeeId: id("T_FULL"), moved: 3 },
      tasks: { toEmployeeId: id("T_FULL"), moved: 2 },
    });
    // Audit rows carry ids and codes only: no task or customer text.
    expect(JSON.stringify(rows)).not.toContain("Leaver open task on C1");
    expect(JSON.stringify(rows)).not.toContain("Leaver customer one");
  });

  it("puts each moved customer, enquiry and linked task on the timeline, as a single transfer does", async () => {
    const events = await ctx.prisma.activityEvent.findMany({
      where: {
        organizationId: ctx.orgA,
        eventType: { in: ["customer.owner_changed", "task.reassigned"] },
      },
    });
    const customerOwner = events.filter((e) => e.eventType === "customer.owner_changed");
    expect(customerOwner.map((e) => e.customerId).sort()).toEqual([C1, C2].sort());
    expect(
      events.filter((e) => e.eventType === "task.reassigned").map((e) => e.customerId),
    ).toEqual([C1]);
    const enquiryEvents = await ctx.prisma.activityEvent.count({
      where: { organizationId: ctx.orgA, eventType: "enquiry.owner_changed" },
    });
    expect(enquiryEvents).toBeGreaterThanOrEqual(3);
  });

  it("leaves nothing for the leaver: the preview is empty afterwards", async () => {
    const res = await call(who("HAND_ALL"), "get", handoverUrl(src()));
    expect(crmHandoverPreviewSchema.parse(res.body)).toEqual({
      employeeId: src(),
      customers: { count: 0 },
      enquiries: { count: 0 },
      tasks: { count: 0 },
    });
  });
});

describe("POST /employees/:id/crm-handover: all or nothing, and partial types", () => {
  it("a task the target cannot see fails the whole handover with 422 assignee_cannot_see_record", async () => {
    const owner = await ownerOf(ctx);
    const src = id("SRC_BAD");
    const movable = await apiCustomer(ctx, "Would have moved", src);
    const notSeenByTarget = await apiCustomer(
      ctx,
      "Owned by the organisation owner",
      owner.employeeId,
    );
    await apiTask(ctx.owner, {
      title: "Linked to a customer the target cannot see",
      customerId: notSeenByTarget,
      assigneeId: src,
    });
    const before = await ownership();
    const res = await call(who("HAND_ALL"), "post", handoverUrl(src), {
      customers: { toEmployeeId: id("T_OWN") },
      tasks: { toEmployeeId: id("T_OWN") },
      reason: HANDOVER_REASON,
    });
    expect(res.status).toBe(422);
    expect(res.body.fieldErrors?.[0]).toMatchObject({
      path: "tasks",
      code: "assignee_cannot_see_record",
    });
    // Rolled back: the customer that would have moved is still the leaver's, nothing was audited.
    expect((await rowOf(ctx, "customer", movable)).ownerId).toBe(src);
    expect(await ownership()).toEqual(before);
    const audited = await ctx.prisma.auditLog.count({
      where: { organizationId: ctx.orgA, action: "CRM_HANDOVER_COMPLETED", entityId: src },
    });
    expect(audited).toBe(0);
  });

  it("moves only the requested types and returns only their sections", async () => {
    const src = id("SRC_CUST");
    const customer = await apiCustomer(ctx, "Only customers move", src);
    await apiTask(ctx.owner, { type: "GENERAL", title: "Stays with the leaver", assigneeId: src });
    const owned = await ctx.prisma.customer.count({
      where: { organizationId: ctx.orgA, ownerId: src },
    });
    const res = await call(who("HAND_CUST"), "post", handoverUrl(src), {
      customers: { toEmployeeId: id("T_FULL") },
      reason: HANDOVER_REASON,
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ customers: { moved: owned } });
    expect(owned).toBeGreaterThanOrEqual(1);
    expect((await rowOf(ctx, "customer", customer)).ownerId).toBe(id("T_FULL"));
    const stays = await ctx.prisma.task.count({ where: { assigneeId: src, status: "OPEN" } });
    expect(stays).toBe(1);
  });

  it("moves nothing and still succeeds (moved 0), with the summary audited", async () => {
    const src = id("SRC_EMPTY");
    await deactivate(ctx, src);
    const res = await call(who("HAND_ALL"), "post", handoverUrl(src), {
      customers: { toEmployeeId: id("T_FULL") },
      enquiries: { toEmployeeId: id("T_FULL") },
      tasks: { toEmployeeId: id("T_FULL") },
      reason: HANDOVER_REASON,
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      customers: { moved: 0 },
      enquiries: { moved: 0 },
      tasks: { moved: 0 },
    });
    const summary = await ctx.prisma.auditLog.count({
      where: { organizationId: ctx.orgA, action: "CRM_HANDOVER_COMPLETED", entityId: src },
    });
    expect(summary).toBe(1);
  });
});
