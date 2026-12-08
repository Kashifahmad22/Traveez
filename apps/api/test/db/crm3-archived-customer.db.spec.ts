/**
 * CRM-3-BE on an archived customer: every mutation answers 422 BUSINESS_RULE_VIOLATION with the
 * field error code `customer_archived` (empty path) and writes nothing (no row, no version bump, no
 * ActivityEvent, no audit row). Reads keep working. The 404 checks run first: an out-of-scope,
 * foreign-organisation or non-author caller gets 404, not 422.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  API,
  call,
  insertCustomer,
  setupCrm3,
  STANDARD_PEOPLE,
  who,
  type Crm3Context,
} from "./support/crm3";

let ctx: Crm3Context;
let A: string;
let T1: string; // active traveller, edited / archived in the refused calls
let T2: string; // archived traveller, restore refused
let N: string; // note authored by OWN

const prefsBody = (over: Record<string, unknown> = {}) => ({
  expectedVersion: 1,
  hotelCategory: null,
  roomPreference: null,
  mealPlan: null,
  dietary: [],
  dietaryNotes: null,
  transport: null,
  interests: [],
  remarks: "Seed",
  ...over,
});

/** Every row of the archived customer plus the org audit count: a refused mutation changes none. */
async function state() {
  const [travellers, prefs, interactions, notes, events, audit] = await Promise.all([
    ctx.prisma.traveller.findMany({ where: { customerId: A }, orderBy: { id: "asc" } }),
    ctx.prisma.customerPreferences.findMany({ where: { customerId: A }, orderBy: { id: "asc" } }),
    ctx.prisma.interaction.findMany({ where: { customerId: A }, orderBy: { id: "asc" } }),
    ctx.prisma.note.findMany({ where: { customerId: A }, orderBy: { id: "asc" } }),
    ctx.prisma.activityEvent.findMany({ where: { customerId: A }, orderBy: { id: "asc" } }),
    ctx.prisma.auditLog.count({ where: { organizationId: ctx.orgA } }),
  ]);
  return { travellers, prefs, interactions, notes, events, audit };
}

beforeAll(async () => {
  ctx = await setupCrm3(STANDARD_PEOPLE);
  A = await insertCustomer(ctx, "OWN", "Archived Household");
  const owner = who(ctx, "OWN");
  // Seed while the customer is still active, through the API.
  T1 = (
    await call(owner, "post", `${API}/customers/${A}/travellers`, {
      name: "Kept",
      relation: "SELF",
    })
  ).body.id as string;
  T2 = (
    await call(owner, "post", `${API}/customers/${A}/travellers`, {
      name: "Shelved",
      relation: "SPOUSE",
    })
  ).body.id as string;
  expect(
    (await call(owner, "post", `${API}/travellers/${T2}/archive`, { expectedVersion: 1 })).status,
  ).toBe(200);
  expect(
    (
      await call(
        owner,
        "put",
        `${API}/customers/${A}/preferences`,
        prefsBody({ expectedVersion: 0 }),
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await call(owner, "post", `${API}/customers/${A}/interactions`, {
        channel: "CALL",
        direction: "INBOUND",
        summary: "Seed call",
        occurredAt: "2026-12-01T09:00:00.000Z",
      })
    ).status,
  ).toBe(201);
  N = (
    await call(owner, "post", `${API}/customers/${A}/notes`, {
      body: "Seed note",
      visibility: "RECORD",
    })
  ).body.id as string;

  await ctx.prisma.customer.update({ where: { id: A }, data: { archivedAt: new Date() } });
}, 120_000);

afterAll(async () => {
  await ctx?.close();
});

describe("refused mutations on an archived customer", () => {
  const cases: Array<{ name: string; run: () => ReturnType<typeof call> }> = [
    {
      name: "traveller create",
      run: () =>
        call(who(ctx, "OWN"), "post", `${API}/customers/${A}/travellers`, {
          name: "Late",
          relation: "SELF",
        }),
    },
    {
      name: "traveller edit",
      run: () =>
        call(who(ctx, "OWN"), "patch", `${API}/travellers/${T1}`, {
          expectedVersion: 1,
          name: "Renamed",
        }),
    },
    {
      name: "traveller archive",
      run: () =>
        call(who(ctx, "OWN"), "post", `${API}/travellers/${T1}/archive`, { expectedVersion: 1 }),
    },
    {
      name: "traveller restore",
      run: () =>
        call(who(ctx, "OWN"), "post", `${API}/travellers/${T2}/restore`, { expectedVersion: 2 }),
    },
    {
      name: "preferences PUT",
      run: () =>
        call(
          who(ctx, "OWN"),
          "put",
          `${API}/customers/${A}/preferences`,
          prefsBody({ remarks: "Changed" }),
        ),
    },
    {
      name: "interaction log",
      run: () =>
        call(who(ctx, "PEER"), "post", `${API}/customers/${A}/interactions`, {
          channel: "CALL",
          direction: "OUTBOUND",
          summary: "Late call",
          occurredAt: "2026-12-02T09:00:00.000Z",
        }),
    },
    {
      name: "note create",
      run: () =>
        call(who(ctx, "OWN"), "post", `${API}/customers/${A}/notes`, {
          body: "Late note",
          visibility: "RECORD",
        }),
    },
    {
      name: "note edit (author)",
      run: () =>
        call(who(ctx, "OWN"), "patch", `${API}/notes/${N}`, { expectedVersion: 1, body: "Edited" }),
    },
  ];

  it.each(cases)(
    "$name: 422 customer_archived with an empty path, nothing written",
    async ({ run }) => {
      const before = await state();
      const res = await run();
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("BUSINESS_RULE_VIOLATION");
      expect(res.body.fieldErrors).toMatchObject([{ path: "", code: "customer_archived" }]);
      expect(await state()).toEqual(before);
    },
  );
});

describe("reads keep working on an archived customer", () => {
  it("GET of travellers, preferences, interactions and notes answers 200", async () => {
    const urls = [
      `${API}/customers/${A}/travellers`,
      `${API}/customers/${A}/travellers?includeArchived=true`,
      `${API}/customers/${A}/preferences`,
      `${API}/customers/${A}/interactions`,
      `${API}/customers/${A}/notes`,
    ];
    for (const url of urls) {
      expect((await call(who(ctx, "PEER"), "get", url)).status, url).toBe(200);
    }
  });

  it("the seeded rows are still served", async () => {
    const travellers = await call(
      who(ctx, "PEER"),
      "get",
      `${API}/customers/${A}/travellers?includeArchived=true`,
    );
    expect(travellers.body.items.map((t: { name: string }) => t.name).sort()).toEqual([
      "Kept",
      "Shelved",
    ]);
    const prefs = await call(who(ctx, "PEER"), "get", `${API}/customers/${A}/preferences`);
    expect(prefs.body.remarks).toBe("Seed");
    const notes = await call(who(ctx, "PEER"), "get", `${API}/customers/${A}/notes`);
    expect(notes.body.items.map((n: { body: string }) => n.body)).toEqual(["Seed note"]);
  });
});

describe("404 checks run before the archived check", () => {
  it("out of scope (customers.view own, not the owner) is 404 on every write", async () => {
    const before = await state();
    const calls = [
      call(who(ctx, "OUT"), "post", `${API}/customers/${A}/travellers`, {
        name: "X",
        relation: "SELF",
      }),
      call(
        who(ctx, "OUT"),
        "put",
        `${API}/customers/${A}/preferences`,
        prefsBody({ remarks: "X" }),
      ),
      call(who(ctx, "OUT"), "post", `${API}/customers/${A}/interactions`, {
        channel: "CALL",
        direction: "INBOUND",
        summary: "X",
        occurredAt: "2026-12-02T09:00:00.000Z",
      }),
      call(who(ctx, "OUT"), "post", `${API}/customers/${A}/notes`, {
        body: "X",
        visibility: "RECORD",
      }),
    ];
    for (const res of await Promise.all(calls)) expect(res.status).toBe(404);
    expect(await state()).toEqual(before);
  });

  it("a foreign organisation is 404 on an interaction log", async () => {
    const res = await call(ctx.ownerB, "post", `${API}/customers/${A}/interactions`, {
      channel: "CALL",
      direction: "INBOUND",
      summary: "Foreign",
      occurredAt: "2026-12-02T09:00:00.000Z",
    });
    expect(res.status).toBe(404);
  });

  it("a non-author editing the note is 404, not 422", async () => {
    const res = await call(who(ctx, "PEER"), "patch", `${API}/notes/${N}`, {
      expectedVersion: 1,
      body: "Mine",
    });
    expect(res.status).toBe(404);
  });

  it("a missing note is 404, not 422", async () => {
    const res = await call(who(ctx, "OWN"), "patch", `${API}/notes/${randomUUID()}`, {
      expectedVersion: 1,
      body: "x",
    });
    expect(res.status).toBe(404);
  });
});
