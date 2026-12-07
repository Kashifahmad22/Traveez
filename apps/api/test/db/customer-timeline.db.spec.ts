/**
 * CRM-2-BE (D-068): the ActivityEvent store, its producers and GET /customers/:id/timeline.
 *
 * Organisation A (owner O)
 *   SALES   VOWN  customers.view own: owner of C
 *           VASG  customers.view assigned: C assigned to them
 *           VDEP  customers.view department
 *           VALL  customers.view all
 *           VFIN  customers.view all + sensitive.customer_payments
 *           NOV   customers.create own only (no customers.view)
 *           REQ   customers.create own + customers.view assigned (access requester)
 *   HOTELS  H1    customers.view own: owner of CH
 * Organisation B: B1 owns CB.
 * Synthetic FINANCIAL/COST rows and rows of types CRM-2-BE does not produce are inserted with SQL:
 * no Phase 2 type is FINANCIAL or COST (D-068 (1)).
 */
import { randomUUID } from "node:crypto";
import type { INestApplication } from "@nestjs/common";
import {
  decodeTimelineCursor,
  type PermissionGrant,
  timelineItemSchema,
  timelineResultSchema,
  type TimelineItem,
} from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/db/prisma.service";
import { runSeed } from "../../src/db/seed";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { DATABASE_URL, newPrisma, rawQuery, resetDatabase } from "./support/db";
import { activateAndLoginOwner, bootApp, createEmployee, g, login, seed } from "./support/fixtures";
import type { Browser } from "./support/http";

const API = "/api/v1";
const reason = "Timeline test";

let app: INestApplication;
let prisma: PrismaClient;
let orgA: string;
let orgB: string;
const B = {} as Record<string, Browser>;
const E = {} as Record<string, { userId: string; employeeId: string; departmentId: string }>;
const C = {} as { C: string; CH: string; CB: string };

function emp(key: string) {
  const p = E[key];
  if (!p) throw new Error(`fixture ${key} was not created`);
  return p;
}
function br(key: string) {
  const b = B[key];
  if (!b) throw new Error(`browser ${key} was not created`);
  return b;
}
async function person(
  org: string,
  key: string,
  dept: string,
  grants: PermissionGrant[],
  sensitive: "sensitive.customer_payments"[] = [],
) {
  E[key] = await createEmployee(prisma, org, {
    email: `${key.toLowerCase()}@${org === orgA ? "ghar" : "ghar-b"}.test`,
    name: `Person ${key}`,
    departmentCode: dept,
    grants,
    sensitive,
  });
}
let phoneSeq = 0;
const nextPhone = () => `+91639104${String(phoneSeq++).padStart(4, "0")}`;
async function insertCustomer(org: string, ownerKey: string, name: string) {
  const o = emp(ownerKey);
  const c = await prisma.customer.create({
    data: {
      organizationId: org,
      type: "INDIVIDUAL",
      displayName: name,
      email: `${name.toLowerCase().replace(/\W/g, "")}@example.test`,
      ownerId: o.employeeId,
      createdById: o.employeeId,
      departmentId: o.departmentId,
      phones: { create: [{ phoneE164: nextPhone(), isPrimary: true }] },
    },
  });
  return c.id;
}

/** Inserts an event row directly (synthetic fixtures). Returns its id. */
async function insertEvent(
  customerId: string,
  occurredAt: Date,
  opts: { type?: string; sensitivity?: string; id?: string; payload?: object; org?: string } = {},
) {
  const id = opts.id ?? randomUUID();
  await rawQuery(
    `INSERT INTO "ActivityEvent" ("id","organizationId","customerId","entityType","entityId","eventType","actorId","payload","sensitivity","occurredAt")
     VALUES ($1,$2,$3,'CUSTOMER',$3,$4,NULL,$5::jsonb,$6::"EventSensitivity",$7)`,
    [
      id,
      opts.org ?? orgA,
      customerId,
      opts.type ?? "customer.archived",
      JSON.stringify(opts.payload ?? {}),
      opts.sensitivity ?? "NORMAL",
      occurredAt.toISOString(),
    ],
  );
  return id;
}

const timeline = (key: string, id: string, query = "") =>
  br(key).get(`${API}/customers/${id}/timeline${query}`);

/** Every page for `key`, following nextCursor. */
async function allPages(key: string, id: string, limit: number) {
  const pages: TimelineItem[][] = [];
  let cursor: string | null = null;
  do {
    const q: string = `?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const r = await timeline(key, id, q);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const body = timelineResultSchema.parse(r.body);
    pages.push(body.items);
    cursor = body.nextCursor;
    if (pages.length > 100) throw new Error("pagination does not terminate");
  } while (cursor !== null);
  return pages;
}

async function eventsOf(customerId: string) {
  return prisma.activityEvent.findMany({
    where: { customerId },
    orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
  });
}
const countEvents = () => prisma.activityEvent.count();

beforeAll(async () => {
  await resetDatabase();
  prisma = newPrisma();
  app = await bootApp();
  const a = await seed(prisma);
  orgA = a.organizationId;
  B.O = (await activateAndLoginOwner(app, a)).browser;
  const b = await runSeed(prisma, {
    DATABASE_URL,
    APP_ORIGIN: "http://localhost:5173",
    SEED_ORG_LEGAL_NAME: "Org B (test)",
    SEED_ORG_TRADE_NAME: "Org B",
    SEED_OWNER_EMAIL: "owner-b@ghar-b.test",
    SEED_OWNER_NAME: "Owner B",
    SEED_BUSINESS_STRUCTURE: "SOLE_PROPRIETORSHIP",
  });
  orgB = b.organizationId;

  await person(orgA, "VOWN", "SALES", [g("customers", "view", "own")]);
  await person(orgA, "VASG", "SALES", [g("customers", "view", "assigned")]);
  await person(orgA, "VDEP", "SALES", [g("customers", "view", "department")]);
  await person(orgA, "VALL", "SALES", [g("customers", "view", "all")]);
  await person(
    orgA,
    "VFIN",
    "SALES",
    [g("customers", "view", "all")],
    ["sensitive.customer_payments"],
  );
  await person(orgA, "NOV", "SALES", [g("customers", "create", "own")]);
  await person(orgA, "REQ", "SALES", [
    g("customers", "create", "own"),
    g("customers", "view", "assigned"),
  ]);
  await person(orgA, "H1", "HOTELS", [g("customers", "view", "own")]);
  for (const k of ["VOWN", "VASG", "VDEP", "VALL", "VFIN", "NOV", "REQ", "H1"])
    B[k] = await login(app, `${k.toLowerCase()}@ghar.test`);
  await person(orgB, "B1", "SALES", [g("customers", "view", "own")]);

  C.C = await insertCustomer(orgA, "VOWN", "Sharma Family");
  C.CH = await insertCustomer(orgA, "H1", "Hotel Desk Guest");
  C.CB = await insertCustomer(orgB, "B1", "Org B Guest");
  await prisma.resourceAssignment.create({
    data: {
      organizationId: orgA,
      resourceType: "CUSTOMER",
      resourceId: C.C,
      employeeId: emp("VASG").employeeId,
      role: "SECONDARY",
      assignedById: emp("VOWN").employeeId,
    },
  });
  await insertEvent(C.C, new Date("2026-12-01T10:00:00.000Z"));
  await insertEvent(C.CH, new Date("2026-12-01T10:00:00.000Z"));
  await insertEvent(C.CB, new Date("2026-12-01T10:00:00.000Z"), { org: orgB });
}, 120_000);

afterAll(async () => {
  await app?.close();
  await prisma?.$disconnect();
});

// ---- Store ------------------------------------------------------------------------------------

describe("ActivityEvent store", () => {
  it("is append-only: UPDATE, DELETE and TRUNCATE are refused", async () => {
    const [row] = await eventsOf(C.C);
    if (!row) throw new Error("no event");
    await expect(
      rawQuery(`UPDATE "ActivityEvent" SET "eventType" = 'x' WHERE id = $1`, [row.id]),
    ).rejects.toThrow(/append-only/);
    await expect(rawQuery(`DELETE FROM "ActivityEvent" WHERE id = $1`, [row.id])).rejects.toThrow(
      /append-only/,
    );
    await expect(rawQuery(`TRUNCATE "ActivityEvent"`)).rejects.toThrow(/append-only/);
    expect(await prisma.activityEvent.count({ where: { id: row.id } })).toBe(1);
  });

  it("keeps organisations apart and payloads as objects; enquiryId stays NULL until CRM-4", async () => {
    // Customer of org B with organizationId of org A: the composite foreign key refuses it.
    await expect(insertEvent(C.CB, new Date(), { org: orgA })).rejects.toThrow(/foreign key/);
    await expect(
      rawQuery(
        `INSERT INTO "ActivityEvent" ("id","organizationId","customerId","entityType","entityId","eventType","payload","sensitivity")
         VALUES ($1,$2,$3,'CUSTOMER',$3,'customer.archived','[]'::jsonb,'NORMAL')`,
        [randomUUID(), orgA, C.C],
      ),
    ).rejects.toThrow(/ActivityEvent_payload_object/);
    await expect(
      rawQuery(
        `INSERT INTO "ActivityEvent" ("id","organizationId","customerId","enquiryId","entityType","entityId","eventType","payload","sensitivity")
         VALUES ($1,$2,$3,$4,'CUSTOMER',$3,'customer.archived','{}'::jsonb,'NORMAL')`,
        [randomUUID(), orgA, C.C, randomUUID()],
      ),
    ).rejects.toThrow(/ActivityEvent_enquiry_not_yet/);
    // An actor from another organisation is refused as well.
    await expect(
      rawQuery(
        `INSERT INTO "ActivityEvent" ("id","organizationId","customerId","entityType","entityId","eventType","actorId","payload","sensitivity")
         VALUES ($1,$2,$3,'CUSTOMER',$3,'customer.archived',$4,'{}'::jsonb,'NORMAL')`,
        [randomUUID(), orgA, C.C, emp("B1").employeeId],
      ),
    ).rejects.toThrow(/foreign key/);
  });
});

// ---- Producers --------------------------------------------------------------------------------

describe("CRM-1 mutations write exactly one event in their own transaction", () => {
  let id: string;
  let phone: string;

  const newOnes = async (before: number) => {
    const all = await prisma.activityEvent.findMany({
      orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
    });
    return all.slice(before);
  };
  const version = async () => (await prisma.customer.findUniqueOrThrow({ where: { id } })).version;

  it("customer.created", async () => {
    const before = await countEvents();
    phone = nextPhone();
    const r = await br("O").post(`${API}/customers`, {
      type: "INDIVIDUAL",
      displayName: "Producer Family",
      phone,
      email: "producer@example.test",
      country: "IN",
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    id = r.body.id;
    const added = await newOnes(before);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      organizationId: orgA,
      customerId: id,
      entityType: "CUSTOMER",
      entityId: id,
      eventType: "customer.created",
      sensitivity: "NORMAL",
      enquiryId: null,
      payload: { displayName: "Producer Family", type: "INDIVIDUAL" },
    });
    const ownerEmp = await prisma.employee.findFirstOrThrow({
      where: { organizationId: orgA, user: { ownedOrganization: { isNot: null } } },
    });
    expect(added[0]?.actorId).toBe(ownerEmp.id);
  });

  it("customer.updated names the changed fields only (phones as 'phones'); a no-op writes nothing", async () => {
    let before = await countEvents();
    const r = await br("O").send("patch", `${API}/customers/${id}`, {
      email: "changed@example.test",
      city: "Pune",
      alternatePhones: [nextPhone()],
      expectedVersion: await version(),
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const added = await newOnes(before);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ eventType: "customer.updated" });
    expect((added[0]?.payload as { changedFields: string[] }).changedFields.sort()).toEqual(
      ["city", "email", "phones"].sort(),
    );
    expect(JSON.stringify(added[0]?.payload)).not.toContain("changed@example.test");
    expect(JSON.stringify(added[0]?.payload)).not.toContain("Pune");

    before = await countEvents();
    const noop = await br("O").send("patch", `${API}/customers/${id}`, {
      city: "Pune",
      expectedVersion: await version(),
    });
    expect(noop.status).toBe(200);
    expect(await countEvents()).toBe(before);
  });

  it("customer.owner_changed carries from/to employee ids", async () => {
    const before = await countEvents();
    const fromId = (await prisma.customer.findUniqueOrThrow({ where: { id } })).ownerId;
    const r = await br("O").post(`${API}/customers/${id}/owner`, {
      employeeId: emp("VOWN").employeeId,
      reason,
      expectedVersion: await version(),
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const added = await newOnes(before);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      eventType: "customer.owner_changed",
      entityId: id,
      payload: { fromEmployeeId: fromId, toEmployeeId: emp("VOWN").employeeId },
    });
  });

  it("customer.archived and customer.restored", async () => {
    let before = await countEvents();
    expect((await br("O").post(`${API}/customers/${id}/archive`, { reason })).status).toBe(200);
    let added = await newOnes(before);
    expect(added.map((e) => [e.eventType, e.payload])).toEqual([["customer.archived", {}]]);
    before = await countEvents();
    expect((await br("O").post(`${API}/customers/${id}/restore`, { reason })).status).toBe(200);
    added = await newOnes(before);
    expect(added.map((e) => [e.eventType, e.payload])).toEqual([["customer.restored", {}]]);
  });

  it("access requested / cancelled / requested / rejected / requested / approved", async () => {
    const requester = emp("REQ").employeeId;
    const ask = async () => {
      const before = await countEvents();
      const r = await br("REQ").post(`${API}/customer-access-requests`, { phone, reason });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      const added = await newOnes(before);
      expect(added).toHaveLength(1);
      expect(added[0]).toMatchObject({
        eventType: "customer.access_requested",
        customerId: id,
        entityType: "ACCESS_REQUEST",
        entityId: r.body.id,
        actorId: requester,
        payload: { requestId: r.body.id, requesterId: requester },
      });
      expect(JSON.stringify(added[0]?.payload)).not.toContain(phone);
      return r.body.id as string;
    };
    const decided = async (call: () => Promise<{ status: number }>, type: string, req: string) => {
      const before = await countEvents();
      const res = (await call()) as { status: number; body?: unknown };
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const added = await newOnes(before);
      expect(added.map((e) => [e.eventType, e.entityId, e.payload])).toEqual([
        [type, req, { requestId: req, requesterId: requester }],
      ]);
    };
    const r1 = await ask();
    await decided(
      () => br("REQ").post(`${API}/customer-access-requests/${r1}/cancel`),
      "customer.access_cancelled",
      r1,
    );
    const r2 = await ask();
    await decided(
      () =>
        br("O").post(`${API}/customer-access-requests/${r2}/reject`, { note: "Not your account" }),
      "customer.access_rejected",
      r2,
    );
    const r3 = await ask();
    await decided(
      () => br("O").post(`${API}/customer-access-requests/${r3}/approve`, {}),
      "customer.access_approved",
      r3,
    );
  });

  it("failed mutations write no event", async () => {
    const before = await countEvents();
    const v = await version();
    // Stale version, archived edits, repeated archive, invalid owner, decided request.
    expect(
      (
        await br("O").send("patch", `${API}/customers/${id}`, {
          city: "Goa",
          expectedVersion: v - 1,
        })
      ).status,
    ).toBe(409);
    expect((await br("O").post(`${API}/customers/${id}/restore`, { reason })).status).toBe(422);
    expect(
      (
        await br("O").post(`${API}/customers/${id}/owner`, {
          employeeId: emp("NOV").employeeId,
          reason,
          expectedVersion: v,
        })
      ).status,
    ).toBe(400);
    // Duplicate phone on create.
    expect(
      (
        await br("O").post(`${API}/customers`, {
          type: "INDIVIDUAL",
          displayName: "Dup",
          phone,
          country: "IN",
        })
      ).status,
    ).toBe(409);
    const decidedReq = await prisma.customerAccessRequest.findFirstOrThrow({
      where: { customerId: id, status: "APPROVED" },
    });
    expect(
      (
        await br("O").post(`${API}/customer-access-requests/${decidedReq.id}/reject`, {
          note: "Not your account",
        })
      ).status,
    ).toBe(422);
    expect(await countEvents()).toBe(before);
  });

  it("an event that cannot be written rolls back the business change and its audit row", async () => {
    await rawQuery(`CREATE OR REPLACE FUNCTION "test_fail_activity"() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'activity insert failed'; END; $$;
      CREATE TRIGGER "test_fail_activity" BEFORE INSERT ON "ActivityEvent"
      FOR EACH ROW EXECUTE FUNCTION "test_fail_activity"();`);
    try {
      const v = await version();
      const audits = await prisma.auditLog.count();
      const r = await br("O").send("patch", `${API}/customers/${id}`, {
        city: "Shimla",
        expectedVersion: v,
      });
      expect(r.status).toBe(500);
      const row = await prisma.customer.findUniqueOrThrow({ where: { id } });
      expect(row.version).toBe(v);
      expect(row.city).not.toBe("Shimla");
      expect(await prisma.auditLog.count()).toBe(audits);
      const arch = await br("O").post(`${API}/customers/${id}/archive`, { reason });
      expect(arch.status).toBe(500);
      expect((await prisma.customer.findUniqueOrThrow({ where: { id } })).archivedAt).toBeNull();
    } finally {
      await rawQuery(`DROP TRIGGER "test_fail_activity" ON "ActivityEvent";
        DROP FUNCTION "test_fail_activity"();`);
    }
  });

  it("the timeline serves the produced events with current employee names", async () => {
    const r = await timeline("O", id, "?limit=100");
    expect(r.status).toBe(200);
    const body = timelineResultSchema.parse(r.body);
    expect(body.items.map((i) => i.type)).toEqual([
      "customer.access_approved",
      "customer.access_requested",
      "customer.access_rejected",
      "customer.access_requested",
      "customer.access_cancelled",
      "customer.access_requested",
      "customer.restored",
      "customer.archived",
      "customer.owner_changed",
      "customer.updated",
      "customer.created",
    ]);
    const approved = body.items[0];
    expect(approved?.data).toEqual({
      requestId: expect.any(String),
      requester: { employeeId: emp("REQ").employeeId, name: "Person REQ" },
    });
    expect(approved?.actor?.name).toBe("Owner");
    const owner = body.items.find((i) => i.type === "customer.owner_changed");
    expect(owner?.data).toMatchObject({
      to: { employeeId: emp("VOWN").employeeId, name: "Person VOWN" },
    });
    expect(body.items.find((i) => i.type === "customer.updated")?.data).toEqual({
      changedFields: expect.arrayContaining(["email", "city", "phones"]),
    });
  });
});

// ---- Endpoint access --------------------------------------------------------------------------

describe("GET /customers/:id/timeline: access", () => {
  it("customers.view is required (403 without it)", async () => {
    expect((await timeline("NOV", C.C)).status).toBe(403);
  });

  it("follows customers.view record scope: own, assigned, department, all, owner", async () => {
    for (const k of ["O", "VOWN", "VASG", "VDEP", "VALL"]) {
      const r = await timeline(k, C.C);
      expect(r.status, k).toBe(200);
      expect(timelineResultSchema.parse(r.body).items.length, k).toBeGreaterThan(0);
    }
    // Hotel desk customer: outside own, assigned and department scope.
    for (const k of ["VOWN", "VASG", "VDEP"]) expect((await timeline(k, C.CH)).status, k).toBe(404);
    expect((await timeline("VALL", C.CH)).status).toBe(200);
    expect((await timeline("H1", C.CH)).status).toBe(200);
  });

  it("foreign-organisation, missing and malformed ids are the same 404", async () => {
    const bodies = [];
    for (const id of [C.CB, "0193a9f2-6c1e-7b3a-9f00-0000000000ff", "not-a-uuid"]) {
      const r = await timeline("O", id as string);
      expect(r.status, id).toBe(404);
      bodies.push({ code: r.body.code, title: r.body.title, detail: r.body.detail });
    }
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
  });

  it("refuses malformed cursors, bad limits and unknown query keys with 400", async () => {
    for (const q of [
      "?cursor=garbage",
      "?cursor=t1_zz_0193a9f26c1e7b3a9f00",
      `?cursor=t1_${"z".repeat(12)}_0193a9f26c1e7b3a9f000000000000ff`,
      "?cursor=",
      "?limit=0",
      "?limit=101",
      "?limit=abc",
      "?foo=1",
    ]) {
      const r = await timeline("O", C.C, q);
      expect(r.status, q).toBe(400);
      expect(r.body.code, q).toBe("VALIDATION_FAILED");
    }
    const bad = await timeline("O", C.C, "?cursor=garbage");
    expect(bad.body.fieldErrors[0].path).toBe("cursor");
  });
});

// ---- Visibility and pagination ----------------------------------------------------------------

describe("GET /customers/:id/timeline: visibility filtered before pagination", () => {
  let P: string;
  const normal: string[] = [];
  const financial: string[] = [];
  const cost: string[] = [];
  const foreignType: string[] = [];
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 2, 9, minute, 0, 0));

  beforeAll(async () => {
    P = await insertCustomer(orgA, "VOWN", "Pagination Family");
    // Oldest to newest. Hidden runs sit at page boundaries and at the very end (oldest).
    let m = 0;
    for (let i = 0; i < 4; i++)
      financial.push(await insertEvent(P, at(m++), { sensitivity: "FINANCIAL" }));
    for (let i = 0; i < 3; i++) cost.push(await insertEvent(P, at(m++), { sensitivity: "COST" }));
    for (let i = 0; i < 5; i++) {
      normal.push(await insertEvent(P, at(m++)));
      financial.push(await insertEvent(P, at(m++), { sensitivity: "FINANCIAL" }));
      cost.push(await insertEvent(P, at(m++), { sensitivity: "COST" }));
    }
    // Equal timestamps: order falls back to id desc.
    const same = at(m++);
    for (const id of [
      "0193a9f2-6c1e-7b3a-9f00-000000000a01",
      "0193a9f2-6c1e-7b3a-9f00-000000000a03",
      "0193a9f2-6c1e-7b3a-9f00-000000000a02",
    ])
      normal.push(await insertEvent(P, same, { id }));
    // Types CRM-2-BE does not produce: their facts (module, current private audience, related
    // scope) cannot be computed yet, so they are never served (fail closed), owner included.
    foreignType.push(
      await insertEvent(P, at(m++), {
        type: "note.created",
        payload: { noteId: randomUUID(), visibility: "PRIVATE", excerpt: "secret" },
      }),
      await insertEvent(P, at(m++), { type: "payment.recorded" }),
    );
    for (let i = 0; i < 2; i++) normal.push(await insertEvent(P, at(m++)));
    for (let i = 0; i < 3; i++)
      financial.push(await insertEvent(P, at(m++), { sensitivity: "FINANCIAL" }));
  });

  const ids = (pages: TimelineItem[][]) => pages.flat().map((i) => i.id);

  it("without sensitive.customer_payments: full pages of NORMAL events only, no hint of hidden ones", async () => {
    for (const limit of [1, 2, 3, 4, 7]) {
      const pages = await allPages("VALL", P, limit);
      // Every page but the last is full; the last is non-empty unless there was nothing at all.
      pages.slice(0, -1).forEach((p) => expect(p).toHaveLength(limit));
      const got = ids(pages);
      expect(new Set(got).size).toBe(got.length);
      expect(got.sort()).toEqual([...normal].sort());
      expect(pages.at(-1)?.length).toBeGreaterThan(0);
    }
  });

  it("filters in SQL: one query per page even where hidden rows outnumber visible ones", async () => {
    // Count the timeline's queries by wrapping the delegate the service uses.
    const client = app.get(PrismaService);
    const delegate = client.activityEvent;
    expect(client.activityEvent).toBe(delegate);
    const original = delegate.findMany.bind(delegate);
    let queries = 0;
    delegate.findMany = ((...args: Parameters<typeof original>) => {
      queries++;
      return original(...args);
    }) as typeof delegate.findMany;
    try {
      const pages = await allPages("VALL", P, 1);
      expect(pages.flat()).toHaveLength(normal.length);
      // Each hidden run (up to 7 rows) would otherwise need extra round trips.
      expect(queries).toBe(pages.length);
    } finally {
      delegate.findMany = original as typeof delegate.findMany;
    }
  });

  it("with sensitive.customer_payments: NORMAL and FINANCIAL, never COST", async () => {
    const got = ids(await allPages("VFIN", P, 4));
    expect(got.sort()).toEqual([...normal, ...financial].sort());
  });

  it("the organisation owner sees FINANCIAL but never COST or unproduced types", async () => {
    const got = ids(await allPages("O", P, 5));
    expect(got.sort()).toEqual([...normal, ...financial].sort());
    for (const id of [...cost, ...foreignType]) expect(got).not.toContain(id);
  });

  it("orders by occurredAt desc, then id desc (equal timestamps)", async () => {
    const items = (await allPages("VALL", P, 3)).flat();
    for (let i = 1; i < items.length; i++) {
      const a = items[i - 1];
      const b = items[i];
      if (!a || !b) continue;
      const ta = Date.parse(a.occurredAt);
      const tb = Date.parse(b.occurredAt);
      expect(ta > tb || (ta === tb && a.id > b.id), `${a.id} before ${b.id}`).toBe(true);
    }
    const same = items.filter((i) => i.id.startsWith("0193a9f2-6c1e-7b3a-9f00-000000000a0"));
    expect(same.map((i) => i.id.slice(-3))).toEqual(["a03", "a02", "a01"]);
    expect(items[0]?.occurredAt).toMatch(/\.\d{3}Z$/);
  });

  it("events committed between pages are neither duplicated nor skipped (keyset cursor)", async () => {
    const first = timelineResultSchema.parse((await timeline("VALL", P, "?limit=3")).body);
    // Newer events arrive after the first page.
    const late = [await insertEvent(P, new Date()), await insertEvent(P, new Date(Date.now() + 5))];
    const seen = [...first.items.map((i) => i.id)];
    let cursor = first.nextCursor;
    while (cursor) {
      const page = timelineResultSchema.parse(
        (await timeline("VALL", P, `?limit=3&cursor=${encodeURIComponent(cursor)}`)).body,
      );
      seen.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor;
    }
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.sort()).toEqual([...normal].sort());
    // A refresh shows them first.
    const refreshed = timelineResultSchema.parse((await timeline("VALL", P, "?limit=2")).body);
    expect(refreshed.items.map((i) => i.id).sort()).toEqual([...late].sort());
    normal.push(...late);
  });

  it("nextCursor is the key of the last item returned", async () => {
    const page = timelineResultSchema.parse((await timeline("VALL", P, "?limit=2")).body);
    const last = page.items.at(-1);
    expect(decodeTimelineCursor(page.nextCursor ?? "")).toEqual({
      occurredAt: last?.occurredAt,
      id: last?.id,
    });
  });
});

// ---- Serialisation ----------------------------------------------------------------------------

describe("GET /customers/:id/timeline: strict views", () => {
  const FORBIDDEN = new Set([
    "sensitivity",
    "payload",
    "entityId",
    "entityType",
    "eventType",
    "organizationId",
    "customerId",
    "actorId",
    "phoneE164",
    "email",
    "gstin",
    "before",
    "after",
    "reason",
    "note",
    "decisionNote",
  ]);
  function keysOf(v: unknown, out: string[] = []): string[] {
    if (Array.isArray(v)) v.forEach((x) => keysOf(x, out));
    else if (v && typeof v === "object")
      for (const [k, x] of Object.entries(v)) {
        out.push(k);
        keysOf(x, out);
      }
    return out;
  }

  it("every item matches its strict per-type schema and carries no forbidden key or value", async () => {
    const customers = await prisma.customer.findMany({
      where: { organizationId: orgA },
      include: { phones: true },
    });
    for (const c of customers) {
      const r = await timeline("O", c.id, "?limit=100");
      expect(r.status).toBe(200);
      for (const item of r.body.items) timelineItemSchema.parse(item);
      for (const k of keysOf(r.body)) expect(FORBIDDEN.has(k), `${c.id}: ${k}`).toBe(false);
      const text = JSON.stringify(r.body);
      for (const ph of c.phones) expect(text).not.toContain(ph.phoneE164);
      if (c.email) expect(text).not.toContain(c.email);
      if (c.gstin) expect(text).not.toContain(c.gstin);
    }
  });
});
