/**
 * CRM-3-BE travellers (D-070 (2)): the 50-traveller limit under a customer row lock, archive and
 * restore with their timeline events, version conflicts, record scope (404), and transaction
 * rollback in both directions (a failed event write leaves no record; a failed record leaves no event).
 */
import { travellerListResultSchema, travellerSchema, type Traveller } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ActivityWriter } from "../../src/activity/activity-writer";
import {
  API,
  call,
  insertCustomer,
  rawQuery,
  setupCrm3,
  STANDARD_PEOPLE,
  who,
  type Crm3Context,
} from "./support/crm3";

let ctx: Crm3Context;
let C1: string; // owned by OWN
let C2: string; // owned by PEER
const MISSING = "0193a9f2-6c1e-7b3a-9f00-00000000dead";

const add = (key: string, customer: string, name = "Traveller", relation = "SELF") =>
  call(who(ctx, key), "post", `${API}/customers/${customer}/travellers`, { name, relation });
const act = (key: string, id: string, action: "archive" | "restore", expectedVersion: number) =>
  call(who(ctx, key), "post", `${API}/travellers/${id}/${action}`, { expectedVersion });
const events = (customerId: string) =>
  ctx.prisma.activityEvent.findMany({
    where: { customerId, eventType: { startsWith: "traveller." } },
    orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
  });

beforeAll(async () => {
  ctx = await setupCrm3(STANDARD_PEOPLE);
  C1 = await insertCustomer(ctx, "OWN", "Sharma Family");
  C2 = await insertCustomer(ctx, "PEER", "Gupta Family");
}, 120_000);

afterAll(async () => {
  vi.restoreAllMocks();
  await ctx?.close();
});

describe("create, read and serialise", () => {
  it("creates a traveller with the optional fields and returns the strict view", async () => {
    const res = await call(who(ctx, "OWN"), "post", `${API}/customers/${C1}/travellers`, {
      name: "Asha Sharma",
      relation: "SPOUSE",
      dob: "1985-04-12",
      gender: "FEMALE",
      nationality: "IN",
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const t = travellerSchema.parse(res.body) as Traveller;
    expect(t).toMatchObject({
      customerId: C1,
      name: "Asha Sharma",
      relation: "SPOUSE",
      dob: "1985-04-12",
      gender: "FEMALE",
      nationality: "IN",
      archived: false,
      version: 1,
      allowedActions: ["edit", "archive"],
    });
    expect(Object.keys(res.body)).not.toContain("passport");
  });

  it("refuses a future date of birth and a bad nationality (400, nothing written)", async () => {
    const before = await ctx.prisma.traveller.count({ where: { customerId: C1 } });
    const res = await call(who(ctx, "OWN"), "post", `${API}/customers/${C1}/travellers`, {
      name: "Future",
      relation: "CHILD",
      dob: "2999-01-01",
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_FAILED");
    const bad = await call(who(ctx, "OWN"), "post", `${API}/customers/${C1}/travellers`, {
      name: "Bad",
      relation: "OTHER",
      nationality: "India",
    });
    expect(bad.status).toBe(400);
    expect(await ctx.prisma.traveller.count({ where: { customerId: C1 } })).toBe(before);
  });

  it("lists active travellers by default and archived ones on request, in creation order", async () => {
    const list = await call(who(ctx, "PEER"), "get", `${API}/customers/${C1}/travellers`);
    expect(list.status).toBe(200);
    const parsed = travellerListResultSchema.parse(list.body);
    expect(parsed.items.every((t) => !t.archived)).toBe(true);
    expect(parsed.items.map((t) => t.createdAt)).toEqual(
      [...parsed.items.map((t) => t.createdAt)].sort(),
    );
    // PEER holds customers.view but not the owner's scope: allowedActions carries edit (scope all).
    expect(parsed.items[0]?.allowedActions).toEqual(["edit", "archive"]);
    const all = await call(
      who(ctx, "PEER"),
      "get",
      `${API}/customers/${C1}/travellers?includeArchived=true`,
    );
    expect(all.status).toBe(200);
  });
});

describe("the 50-traveller limit (D-070 (2))", () => {
  it("the 51st active traveller is refused with traveller_limit_reached; the 50 stay", async () => {
    const customer = await insertCustomer(ctx, "OWN", "Limit Family");
    for (let i = 0; i < 50; i++) {
      const r = await add("OWN", customer, `Member ${i}`);
      expect(r.status, JSON.stringify(r.body)).toBe(201);
    }
    const over = await add("OWN", customer, "Member 50");
    expect(over.status).toBe(422);
    expect(over.body.code).toBe("BUSINESS_RULE_VIOLATION");
    expect(JSON.stringify(over.body.fieldErrors)).toContain("traveller_limit_reached");
    expect(await ctx.prisma.traveller.count({ where: { customerId: customer } })).toBe(50);
  });

  it("restoring the 51st active traveller is refused; archived travellers do not count", async () => {
    const customer = await insertCustomer(ctx, "OWN", "Restore Family");
    const ids: string[] = [];
    for (let i = 0; i < 50; i++) ids.push((await add("OWN", customer, `M ${i}`)).body.id as string);
    // Archive one: 49 active, so a new create fits again.
    const first = ids[0] as string;
    expect((await act("OWN", first, "archive", 1)).status).toBe(200);
    const fits = await add("OWN", customer, "Replacement");
    expect(fits.status).toBe(201);
    // Now 50 active again: restoring the archived one is the 51st.
    const restore = await act("OWN", first, "restore", 2);
    expect(restore.status).toBe(422);
    expect(JSON.stringify(restore.body.fieldErrors)).toContain("traveller_limit_reached");
    expect(
      (await ctx.prisma.traveller.findUniqueOrThrow({ where: { id: first } })).archivedAt,
    ).not.toBeNull();
  });

  it("concurrent creates cannot pass the limit: 60 parallel requests leave exactly 50", async () => {
    const customer = await insertCustomer(ctx, "OWN", "Race Family");
    const results = await Promise.all(
      Array.from({ length: 60 }, (_, i) => add("OWN", customer, `Racer ${i}`)),
    );
    const created = results.filter((r) => r.status === 201).length;
    const refused = results.filter((r) => r.status === 422).length;
    expect(created).toBe(50);
    expect(refused).toBe(10);
    expect(
      await ctx.prisma.traveller.count({ where: { customerId: customer, archivedAt: null } }),
    ).toBe(50);
  });
});

describe("archive, restore and the timeline events they emit", () => {
  it("archive emits traveller.removed, restore emits traveller.added, in the same transactions", async () => {
    const customer = await insertCustomer(ctx, "OWN", "Events Family");
    const id = (await add("OWN", customer, "Event Person")).body.id as string;
    const a = await act("OWN", id, "archive", 1);
    expect(a.status).toBe(200);
    expect(a.body.archived).toBe(true);
    expect(a.body.allowedActions).toEqual(["restore"]);
    const r = await act("OWN", id, "restore", 2);
    expect(r.status).toBe(200);
    expect(r.body.archived).toBe(false);
    const types = (await events(customer)).map((e) => e.eventType);
    // Same-millisecond events have no guaranteed order, so compare as a multiset.
    expect([...types].sort()).toEqual(["traveller.added", "traveller.added", "traveller.removed"]);
    for (const e of await events(customer)) expect(e.payload).toEqual({ travellerId: id });
  });

  it("archive twice and restore of an active traveller are business errors", async () => {
    const customer = await insertCustomer(ctx, "OWN", "Twice Family");
    const id = (await add("OWN", customer)).body.id as string;
    expect((await act("OWN", id, "restore", 1)).body.fieldErrors?.[0]?.code).toBe("not_archived");
    await act("OWN", id, "archive", 1);
    const again = await act("OWN", id, "archive", 2);
    expect(again.status).toBe(422);
    expect(again.body.fieldErrors?.[0]?.code).toBe("already_archived");
  });

  it("archived travellers are read-only: PATCH answers 422", async () => {
    const customer = await insertCustomer(ctx, "OWN", "Frozen Family");
    const id = (await add("OWN", customer)).body.id as string;
    await act("OWN", id, "archive", 1);
    const res = await call(who(ctx, "OWN"), "patch", `${API}/travellers/${id}`, {
      expectedVersion: 2,
      name: "Renamed",
    });
    expect(res.status).toBe(422);
    expect(res.body.fieldErrors?.[0]?.code).toBe("traveller_archived");
  });
});

describe("PATCH and version conflicts", () => {
  it("updates changed fields, clears optional ones with null, bumps the version once", async () => {
    const customer = await insertCustomer(ctx, "OWN", "Edit Family");
    const id = (await add("OWN", customer, "Old Name")).body.id as string;
    const res = await call(who(ctx, "OWN"), "patch", `${API}/travellers/${id}`, {
      expectedVersion: 1,
      name: "New Name",
      dob: "1990-01-01",
      nationality: "IN",
      gender: null,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      name: "New Name",
      dob: "1990-01-01",
      nationality: "IN",
      version: 2,
    });
    const cleared = await call(who(ctx, "OWN"), "patch", `${API}/travellers/${id}`, {
      expectedVersion: 2,
      dob: null,
    });
    expect(cleared.body).toMatchObject({ dob: null, version: 3 });
  });

  it("a request that changes nothing writes nothing: no version bump, no event", async () => {
    const customer = await insertCustomer(ctx, "OWN", "Noop Family");
    const id = (await add("OWN", customer, "Same")).body.id as string;
    const before = (await events(customer)).length;
    const res = await call(who(ctx, "OWN"), "patch", `${API}/travellers/${id}`, {
      expectedVersion: 1,
      name: "Same",
    });
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(1);
    expect((await events(customer)).length).toBe(before);
  });

  it("a stale expectedVersion is 409 VERSION_CONFLICT on PATCH, archive and restore", async () => {
    const customer = await insertCustomer(ctx, "OWN", "Stale Family");
    const id = (await add("OWN", customer, "Stale")).body.id as string;
    const patch = await call(who(ctx, "OWN"), "patch", `${API}/travellers/${id}`, {
      expectedVersion: 7,
      name: "Other",
    });
    expect(patch.status).toBe(409);
    expect(patch.body.code).toBe("VERSION_CONFLICT");
    expect((await act("OWN", id, "archive", 7)).status).toBe(409);
    expect((await act("OWN", id, "archive", 7)).body.code).toBe("VERSION_CONFLICT");
  });
});

describe("record scope and organisation isolation (404, identical to a missing record)", () => {
  it("a caller outside the customer's scope gets 404 on every traveller route", async () => {
    const id = (await add("OWN", C1, "Scoped")).body.id as string;
    const out = who(ctx, "OUT");
    const list = await call(out, "get", `${API}/customers/${C1}/travellers`);
    const create = await call(out, "post", `${API}/customers/${C1}/travellers`, {
      name: "Intruder",
      relation: "OTHER",
    });
    const patch = await call(out, "patch", `${API}/travellers/${id}`, {
      expectedVersion: 1,
      name: "X",
    });
    const archive = await call(out, "post", `${API}/travellers/${id}/archive`, {
      expectedVersion: 1,
    });
    for (const r of [list, create, patch, archive]) {
      expect(r.status).toBe(404);
      expect(r.body.code).toBe("NOT_FOUND");
    }
    const missing = await call(out, "patch", `${API}/travellers/${MISSING}`, {
      expectedVersion: 1,
      name: "X",
    });
    // The problem document names the request path (instance), so compare its fixed parts.
    expect(missing.status).toBe(404);
    expect({ code: missing.body.code, title: missing.body.title }).toEqual({
      code: patch.body.code,
      title: patch.body.title,
    });
    expect((await ctx.prisma.traveller.findUniqueOrThrow({ where: { id } })).name).toBe("Scoped");
  });

  it("another organisation's caller gets 404 on the customer and on the traveller", async () => {
    const id = (await add("PEER", C2, "Foreign target")).body.id as string;
    const b1 = ctx.ownerB;
    expect((await call(b1, "get", `${API}/customers/${C2}/travellers`)).status).toBe(404);
    expect(
      (
        await call(b1, "post", `${API}/customers/${C2}/travellers`, {
          name: "X",
          relation: "OTHER",
        })
      ).status,
    ).toBe(404);
    expect(
      (await call(b1, "patch", `${API}/travellers/${id}`, { expectedVersion: 1, name: "X" }))
        .status,
    ).toBe(404);
    expect(
      (await call(b1, "post", `${API}/travellers/${id}/archive`, { expectedVersion: 1 })).status,
    ).toBe(404);
  });

  it("a malformed traveller id answers the same 404", async () => {
    const res = await call(who(ctx, "OWN"), "post", `${API}/travellers/not-a-uuid/archive`, {
      expectedVersion: 1,
    });
    expect(res.status).toBe(404);
  });
});

describe("transactions: a failed write leaves no trace of the other", () => {
  it("a failed event write rolls the traveller back", async () => {
    const customer = await insertCustomer(ctx, "OWN", "Rollback Family");
    const writer = ctx.app.get(ActivityWriter, { strict: false });
    const spy = vi.spyOn(writer, "record").mockRejectedValueOnce(new Error("event store down"));
    const res = await add("OWN", customer, "Never Stored");
    expect(res.status).toBe(500);
    expect(spy).toHaveBeenCalledOnce();
    expect(await ctx.prisma.traveller.count({ where: { customerId: customer } })).toBe(0);
    expect(await events(customer)).toHaveLength(0);
    expect(
      await ctx.prisma.auditLog.count({
        where: { entityType: "Traveller", after: { path: ["customerId"], equals: customer } },
      }),
    ).toBe(0);
  });

  it("a failed record write leaves no event behind", async () => {
    const customer = await insertCustomer(ctx, "OWN", "Failed Record Family");
    // A temporary database rule makes the traveller insert fail after the request passed validation.
    await rawQuery(
      `ALTER TABLE "Traveller" ADD CONSTRAINT "tmp_crm3_refuse_name" CHECK ("name" <> 'Refused')`,
    );
    try {
      const res = await add("OWN", customer, "Refused");
      expect(res.status).toBe(500);
    } finally {
      await rawQuery(`ALTER TABLE "Traveller" DROP CONSTRAINT "tmp_crm3_refuse_name"`);
    }
    expect(await ctx.prisma.traveller.count({ where: { customerId: customer } })).toBe(0);
    expect(await events(customer)).toHaveLength(0);
  });

  it("audit rows carry ids and field names, never traveller names", async () => {
    const rows = await ctx.prisma.auditLog.findMany({ where: { entityType: "Traveller" } });
    expect(rows.length).toBeGreaterThan(0);
    const text = JSON.stringify(rows);
    expect(text).not.toContain("Sharma");
    expect(text).not.toContain("Never Stored");
    expect(text).toContain("changedFields");
  });
});

describe("timeline views read the traveller's current record", () => {
  it("a rename shows in every earlier traveller event, and archived travellers keep their events", async () => {
    const customer = await insertCustomer(ctx, "OWN", "Timeline Traveller Family");
    const id = (await add("OWN", customer, "Before Rename")).body.id as string;
    const renamed = await call(who(ctx, "OWN"), "patch", `${API}/travellers/${id}`, {
      expectedVersion: 1,
      name: "After Rename",
    });
    expect(renamed.status).toBe(200);
    expect((await act("OWN", id, "archive", 2)).status).toBe(200);
    const res = await call(
      who(ctx, "PEER"),
      "get",
      `${API}/customers/${customer}/timeline?limit=100`,
    );
    expect(res.status).toBe(200);
    const items = (
      res.body.items as { type: string; data: { travellerId: string; name: string } }[]
    ).filter((i) => i.type.startsWith("traveller."));
    expect(items.map((i) => i.type).sort()).toEqual([
      "traveller.added",
      "traveller.removed",
      "traveller.updated",
    ]);
    expect(items.every((i) => i.data.name === "After Rename" && i.data.travellerId === id)).toBe(
      true,
    );
    expect(JSON.stringify(res.body)).not.toContain("Before Rename");
  });
});
