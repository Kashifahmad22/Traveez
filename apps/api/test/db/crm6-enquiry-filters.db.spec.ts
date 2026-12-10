/**
 * CRM-6 enquiry list filters (D-083) on real PostgreSQL: `stage` (lead = NEW/CONTACTED, active =
 * QUALIFIED to QUOTATION_SENT, closed = WON/LOST; ANDed with `status`) and `createdFrom` (createdAt from
 * 00:00 Asia/Kolkata on that date, the boundary checked on both sides of the IST midnight).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rawQuery } from "./support/db";
import { API, call, setupCrm3, type Crm3Context } from "./support/crm4";
import type { Browser } from "./support/http";
import { istDateOf } from "../../src/tasks/task-due";
import { addCrm6Person, apiCustomer, apiEnquiry, CRM6_PEOPLE, ownerOf } from "./support/crm6";

let ctx: Crm3Context;
let NEW_1: string; // lead, created 30 Nov 2026 23:30 IST (before the boundary)
let NEW_2: string; // lead, created 1 Dec 2026 00:30 IST (on the boundary day)
let CONTACTED: string; // lead
let QUALIFIED: string; // active
let LOST: string; // closed

const who = (key: string): Browser => {
  const b = ctx.browsers[key];
  if (!b) throw new Error(`no browser ${key}`);
  return b;
};
const list = async (key: string, query: string) => {
  const res = await call(who(key), "get", `${API}/enquiries?${query}`);
  expect(res.status, query).toBe(200);
  return res.body as { total: number; items: { id: string }[] };
};
const idsOf = (body: { items: { id: string }[] }) => body.items.map((i) => i.id).sort();

beforeAll(async () => {
  ctx = await setupCrm3({});
  await addCrm6Person(ctx, "ENQ_ALL", CRM6_PEOPLE.VIEW_ALL);
  await addCrm6Person(ctx, "ENQ_OWN", CRM6_PEOPLE.VIEW_OWN);
  const owner = await ownerOf(ctx);
  const cust = await apiCustomer(ctx, "Stage filter customer", owner.employeeId);
  NEW_1 = await apiEnquiry(ctx, cust);
  NEW_2 = await apiEnquiry(ctx, cust);
  CONTACTED = await apiEnquiry(ctx, cust);
  QUALIFIED = await apiEnquiry(ctx, cust);
  LOST = await apiEnquiry(ctx, cust);
  const move = (id: string, expectedVersion: number, to: string, lostReason?: string) =>
    call(ctx.owner, "post", `${API}/enquiries/${id}/status`, {
      expectedVersion,
      to,
      ...(lostReason ? { lostReason } : {}),
    });
  expect((await move(CONTACTED, 1, "CONTACTED")).status).toBe(200);
  expect((await move(QUALIFIED, 1, "QUALIFIED")).status).toBe(200);
  expect((await move(LOST, 1, "LOST", "PRICE")).status).toBe(200);
  // Creation dates straddle the IST midnight of 1 December 2026 (IST is UTC+5:30).
  await rawQuery(
    `UPDATE "Enquiry" SET "createdAt" = '2026-11-30T23:30:00+05:30' WHERE "id" = $1::uuid`,
    [NEW_1],
  );
  await rawQuery(
    `UPDATE "Enquiry" SET "createdAt" = '2026-12-01T00:30:00+05:30' WHERE "id" = $1::uuid`,
    [NEW_2],
  );
}, 240_000);
afterAll(async () => {
  await ctx.close();
});

describe("GET /enquiries?stage=", () => {
  it("lead, active and closed split every status; each stage keeps only its statuses", async () => {
    expect(idsOf(await list("ENQ_ALL", "stage=lead&pageSize=100"))).toEqual(
      [NEW_1, NEW_2, CONTACTED].sort(),
    );
    expect(idsOf(await list("ENQ_ALL", "stage=active"))).toEqual([QUALIFIED]);
    expect(idsOf(await list("ENQ_ALL", "stage=closed"))).toEqual([LOST]);
  });

  it("is ANDed with status: a status outside the stage matches nothing", async () => {
    expect((await list("ENQ_ALL", "stage=lead&status=CONTACTED")).total).toBe(1);
    expect((await list("ENQ_ALL", "stage=active&status=CONTACTED")).total).toBe(0);
  });

  it("is refused for an unknown stage", async () => {
    const res = await call(who("ENQ_ALL"), "get", `${API}/enquiries?stage=won-ish`);
    expect(res.status).toBe(400);
  });

  it("keeps the record scope: a view-own user sees only its own enquiries in a stage", async () => {
    expect((await list("ENQ_OWN", "stage=lead")).total).toBe(0);
  });
});

describe("GET /enquiries?createdFrom=", () => {
  it("keeps enquiries created from 00:00 Asia/Kolkata on the date, not earlier", async () => {
    const body = await list("ENQ_ALL", "createdFrom=2026-12-01&stage=lead");
    expect(body.items.map((i) => i.id)).toContain(NEW_2);
    expect(body.items.map((i) => i.id)).not.toContain(NEW_1);
  });

  it("keeps the enquiries of later dates and drops every earlier one (a date after today matches none)", async () => {
    const all = await list("ENQ_ALL", "createdFrom=2026-11-30");
    expect(all.items.map((i) => i.id)).toContain(NEW_1);
    // The day after the day after today (IST) cannot have any enquiry yet.
    const future = istDateOf(new Date(Date.now() + 2 * 86_400_000));
    expect((await list("ENQ_ALL", `createdFrom=${future}`)).total).toBe(0);
  });

  it("combines with stage", async () => {
    expect(idsOf(await list("ENQ_ALL", "createdFrom=2026-12-01&stage=lead"))).toEqual(
      [NEW_2, CONTACTED].sort(),
    );
  });
});
