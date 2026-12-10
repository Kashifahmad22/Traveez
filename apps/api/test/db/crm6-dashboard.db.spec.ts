/**
 * CRM-6 dashboard CRM section (D-083, AC-21) on real PostgreSQL: every figure of `crm` equals the total of
 * the list it names, for an own-scope, a department-scope and an all-scope viewer. Also: the follow-up
 * counts equal GET /tasks?view=assigned&due=…, archived enquiries drop out, and the section is absent for a
 * caller with neither enquiries.view nor followups.view.
 */
import { dashboardSummarySchema } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { istDateOf, istDayStart } from "../../src/tasks/task-due";
import { API, call, setupCrm3, type Crm3Context } from "./support/crm4";
import type { Browser } from "./support/http";
import { addCrm6Person, apiCustomer, apiEnquiry, apiTask, g, ownerOf } from "./support/crm6";

let ctx: Crm3Context;
const HOUR = 3_600_000;
const todayIst = istDateOf(new Date());
const monthStart = `${todayIst.slice(0, 7)}-01`;
const noonToday = new Date(istDayStart(todayIst).getTime() + 12 * HOUR).toISOString();
const noonYesterday = new Date(istDayStart(todayIst).getTime() - 12 * HOUR).toISOString();
const noonTomorrow = new Date(istDayStart(todayIst).getTime() + 36 * HOUR).toISOString();

const who = (key: string): Browser => {
  const b = ctx.browsers[key];
  if (!b) throw new Error(`no browser ${key}`);
  return b;
};

async function summary(key: string) {
  const res = await call(who(key), "get", `${API}/dashboard/summary`);
  expect(res.status).toBe(200);
  return dashboardSummarySchema.parse(res.body);
}

async function total(key: string, path: string): Promise<number> {
  const res = await call(who(key), "get", `${API}${path}`);
  expect(res.status, path).toBe(200);
  return res.body.total as number;
}

beforeAll(async () => {
  ctx = await setupCrm3({});
  await addCrm6Person(ctx, "DASH_OWN", [
    g("dashboard", "view", "all"),
    g("enquiries", "view", "own"),
    g("followups", "view", "own"),
    g("customers", "view", "all"),
  ]);
  await addCrm6Person(ctx, "DASH_DEPT", [
    g("dashboard", "view", "all"),
    g("enquiries", "view", "department"),
    g("followups", "view", "department"),
    g("customers", "view", "all"),
  ]);
  await addCrm6Person(ctx, "DASH_ALL", [
    g("dashboard", "view", "all"),
    g("enquiries", "view", "all"),
    g("followups", "view", "all"),
    g("customers", "view", "all"),
  ]);
  await addCrm6Person(ctx, "DASH_NONE", [
    g("dashboard", "view", "all"),
    g("customers", "view", "all"),
  ]);

  const owner = await ownerOf(ctx);
  const own = ctx.people.DASH_OWN?.employeeId as string;
  const dept = ctx.people.DASH_DEPT?.employeeId as string;
  const cust = await apiCustomer(ctx, "Dashboard customer", owner.employeeId);
  // Two leads, one active, one closed; the owner's, the own-scope user's and the department's.
  await apiEnquiry(ctx, cust, owner.employeeId);
  await apiEnquiry(ctx, cust, own);
  await apiEnquiry(ctx, cust, dept);
  const qualified = await apiEnquiry(ctx, cust, own);
  const res = await call(ctx.owner, "post", `${API}/enquiries/${qualified}/status`, {
    expectedVersion: 1,
    to: "QUALIFIED",
  });
  expect(res.status).toBe(200);
  // Follow-ups for the own-scope user: one due today, one overdue, one due tomorrow (not counted).
  await apiTask(ctx.owner, {
    type: "GENERAL",
    title: "Due today",
    dueAt: noonToday,
    assigneeId: own,
  });
  await apiTask(ctx.owner, {
    type: "GENERAL",
    title: "Overdue",
    dueAt: noonYesterday,
    assigneeId: own,
  });
  await apiTask(ctx.owner, {
    type: "GENERAL",
    title: "Tomorrow",
    dueAt: noonTomorrow,
    assigneeId: own,
  });
}, 240_000);
afterAll(async () => {
  await ctx.close();
});

describe("dashboard crm section equals the lists it names (AC-21)", () => {
  for (const key of ["DASH_OWN", "DASH_DEPT", "DASH_ALL"]) {
    it(`${key}: every enquiry figure equals the total of the matching GET /enquiries`, async () => {
      const crm = (await summary(key)).crm;
      expect(crm?.enquiries).toBeDefined();
      expect(crm?.enquiries?.monthStart).toBe(monthStart);
      expect(crm?.enquiries?.leads).toBe(await total(key, "/enquiries?stage=lead"));
      expect(crm?.enquiries?.active).toBe(await total(key, "/enquiries?stage=active"));
      expect(crm?.enquiries?.createdThisMonth).toBe(
        await total(key, `/enquiries?createdFrom=${monthStart}`),
      );
    });

    it(`${key}: the follow-up figures equal GET /tasks?view=assigned due=today and due=overdue`, async () => {
      const crm = (await summary(key)).crm;
      expect(crm?.followUps?.dueToday).toBe(await total(key, "/tasks?view=assigned&due=today"));
      expect(crm?.followUps?.overdue).toBe(await total(key, "/tasks?view=assigned&due=overdue"));
    });
  }

  it("scopes the counts: the own-scope user counts only its own enquiries", async () => {
    const own = (await summary("DASH_OWN")).crm?.enquiries;
    const all = (await summary("DASH_ALL")).crm?.enquiries;
    expect(own?.scope).toBe("own");
    expect(own?.leads).toBeLessThan(all?.leads ?? 0);
    expect(own?.active).toBe(1);
    expect(all?.scope).toBe("all");
  });

  it("counts the follow-ups of the caller only: due today 1 and overdue 1 for the own-scope user", async () => {
    const f = (await summary("DASH_OWN")).crm?.followUps;
    expect(f).toEqual({ dueToday: 1, overdue: 1 });
    expect((await summary("DASH_ALL")).crm?.followUps).toEqual({ dueToday: 0, overdue: 0 });
  });

  it("drops archived enquiries from the figures, as the list does", async () => {
    const owner = await ownerOf(ctx);
    const cust = await apiCustomer(ctx, "Archived dashboard customer", owner.employeeId);
    const gone = await apiEnquiry(ctx, cust, ctx.people.DASH_ALL?.employeeId as string);
    const before = (await summary("DASH_ALL")).crm?.enquiries?.leads;
    expect(before).toBeDefined();
    const res = await call(ctx.owner, "post", `${API}/enquiries/${gone}/archive`, {
      reason: "Archived for the count",
    });
    expect(res.status).toBe(200);
    expect((await summary("DASH_ALL")).crm?.enquiries?.leads).toBe((before ?? 0) - 1);
    expect((await summary("DASH_ALL")).crm?.enquiries?.leads).toBe(
      await total("DASH_ALL", "/enquiries?stage=lead"),
    );
  });

  it("the owner sees the section with scope all", async () => {
    const crm = (await dashboardSummaryFor(ctx.owner)).crm;
    expect(crm?.enquiries?.scope).toBe("all");
    expect(crm?.followUps).toBeDefined();
  });

  it("is absent for a caller with neither enquiries.view nor followups.view", async () => {
    const body = await summary("DASH_NONE");
    expect(body.crm).toBeUndefined();
  });
});

/** The summary as the owner (the owner browser is not in ctx.browsers). */
async function dashboardSummaryFor(b: Browser) {
  const res = await call(b, "get", `${API}/dashboard/summary`);
  expect(res.status).toBe(200);
  return dashboardSummarySchema.parse(res.body);
}
