/**
 * G1 (D-066): customer create and phone changes are phone probes too. A 409 `phone_in_use` tells the
 * caller that a number belongs to some customer, exactly like a RESTRICTED lookup. So they:
 * - draw from the same per-employee budget as lookups and access requests (30 units per 10 minutes):
 *   one unit per number whose holder the request would reveal (create: every number; update: only
 *   numbers new to that customer), charged all-or-nothing before any check;
 * - write CUSTOMER_LOOKUP_RESTRICTED (source create/update) for every conflicting customer the caller
 *   cannot view, committed before the 409 is answered, also when a concurrent insert lost the race;
 * - keep the 409 contract: no id, name, phone or owner unless the caller can view that customer.
 *
 * Organisation A, SALES: OW owns the restricted customer R (primary + alternate). Every other
 * persona has customers.view/create/edit own and its own fresh budget (the throttle is per employee).
 */
import type { INestApplication } from "@nestjs/common";
import {
  customerDetailSchema,
  duplicateCustomerErrorSchema,
  type PermissionGrant,
} from "@ghar/contracts";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { DATABASE_URL, newPrisma, resetDatabase } from "./support/db";
import { activateAndLoginOwner, bootApp, createEmployee, g, login, seed } from "./support/fixtures";
import type { Browser } from "./support/http";

const API = "/api/v1";
const R_PRIMARY = "+916390001001";
const R_ALT = "+916390001002";
const V_PRIMARY = "+916390001101"; // owned by the visible-duplicate persona itself

let app: INestApplication;
let prisma: PrismaClient;
let org: string;
const B = {} as Record<string, Browser>;
const E = {} as Record<string, { userId: string; employeeId: string; departmentId: string }>;
let R: string;

const own = (a: PermissionGrant["action"]) => g("customers", a, "own");
async function persona(
  key: string,
  grants: PermissionGrant[] = [own("view"), own("create"), own("edit")],
) {
  E[key] = await createEmployee(prisma, org, {
    email: `${key.toLowerCase()}@ghar.test`,
    name: `Person ${key}`,
    departmentCode: "SALES",
    grants,
  });
  B[key] = await login(app, `${key.toLowerCase()}@ghar.test`);
}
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

let seq = 0;
/** A fresh, never-used Indian mobile number for this file. */
const fresh = () => `+91639002${String(seq++).padStart(4, "0")}`;

const create = (key: string, phone: string, alternatePhones: string[] = []) =>
  br(key).post(`${API}/customers`, {
    type: "INDIVIDUAL",
    displayName: `Probe ${phone}`,
    phone,
    alternatePhones,
  });
const patch = (key: string, id: string, body: Record<string, unknown>) =>
  br(key).send("patch", `${API}/customers/${id}`, body);
const lookup = (key: string, phone: string) =>
  br(key).get(`${API}/customers/lookup?phone=${encodeURIComponent(phone)}`);
const restrictedAudits = (key: string) =>
  prisma.auditLog.findMany({
    where: { action: "CUSTOMER_LOOKUP_RESTRICTED", actorUserId: emp(key).userId },
    orderBy: { at: "asc" },
  });
const writes = (key: string) =>
  prisma.auditLog.count({
    where: {
      actorUserId: emp(key).userId,
      action: { in: ["CUSTOMER_CREATED", "CUSTOMER_UPDATED"] },
    },
  });

/** Spends `n` units of `key`'s budget with lookups of fresh numbers (NOT_FOUND, not audited). */
async function spend(key: string, n: number) {
  for (let i = 0; i < n; i++) expect((await lookup(key, fresh())).status).toBe(200);
}

beforeAll(async () => {
  await resetDatabase();
  prisma = newPrisma();
  app = await bootApp();
  const s = await seed(prisma);
  org = s.organizationId;
  await activateAndLoginOwner(app, s);
  await persona("OW");
  const r = await create("OW", R_PRIMARY, [R_ALT]);
  if (r.status !== 201) throw new Error(`fixture R: ${r.status} ${JSON.stringify(r.body)}`);
  R = r.body.id as string;
  for (const k of ["P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8", "P9", "P10", "P11", "P12"])
    await persona(k);
}, 240_000);

afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

describe("restricted duplicates are audited like a RESTRICTED lookup", () => {
  it("create with another employee's primary number: 409 without details, one audit row (create, PRIMARY)", async () => {
    const res = await create("P1", R_PRIMARY);
    expect(res.status).toBe(409);
    const body = duplicateCustomerErrorSchema.parse(res.body);
    expect(body.existingId).toBeUndefined();
    expect(body.fieldErrors).toEqual([
      expect.objectContaining({ path: "phone", code: "phone_in_use" }),
    ]);
    const text = JSON.stringify(res.body);
    for (const secret of [R, "Probe", "Person OW", emp("OW").employeeId, R_ALT])
      expect(text).not.toContain(secret);

    const rows = await restrictedAudits("P1");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entityType: "Customer", entityId: R, organizationId: org });
    expect(rows[0]?.after).toEqual({ source: "create", matchedOn: "PRIMARY", numbers: 1 });
    expect(await writes("P1")).toBe(0);
  });

  it("create with the alternate number as an alternate: field error on alternatePhones.0, audit ALTERNATE", async () => {
    const res = await create("P2", fresh(), [R_ALT]);
    expect(res.status).toBe(409);
    const body = duplicateCustomerErrorSchema.parse(res.body);
    expect(body.fieldErrors.map((f) => f.path)).toEqual(["alternatePhones.0"]);
    expect(body.existingId).toBeUndefined();
    const rows = await restrictedAudits("P2");
    expect(rows.map((r) => r.after)).toEqual([
      { source: "create", matchedOn: "ALTERNATE", numbers: 1 },
    ]);
  });

  it("both of R's numbers in one request: one audit row for the one customer, numbers 2", async () => {
    const res = await create("P3", R_ALT, [R_PRIMARY]);
    expect(res.status).toBe(409);
    expect(duplicateCustomerErrorSchema.parse(res.body).fieldErrors).toHaveLength(2);
    const rows = await restrictedAudits("P3");
    expect(rows.map((r) => r.after)).toEqual([
      { source: "create", matchedOn: "PRIMARY", numbers: 2 },
    ]);
  });

  it("update adding another employee's number: 409, audit (update), nothing written", async () => {
    const mine = await create("P4", fresh());
    expect(mine.status).toBe(201);
    const res = await patch("P4", mine.body.id as string, {
      expectedVersion: 1,
      alternatePhones: [R_PRIMARY],
    });
    expect(res.status).toBe(409);
    expect(duplicateCustomerErrorSchema.parse(res.body).existingId).toBeUndefined();
    const rows = await restrictedAudits("P4");
    expect(rows.map((r) => r.after)).toEqual([
      { source: "update", matchedOn: "PRIMARY", numbers: 1 },
    ]);
    const after = await br("P4").get(`${API}/customers/${mine.body.id as string}`);
    expect(customerDetailSchema.parse(after.body).version).toBe(1);
  });

  it("a visible duplicate answers existingId and is not audited as restricted", async () => {
    const mine = await create("P5", V_PRIMARY);
    expect(mine.status).toBe(201);
    const res = await create("P5", V_PRIMARY);
    expect(res.status).toBe(409);
    expect(duplicateCustomerErrorSchema.parse(res.body).existingId).toBe(mine.body.id);
    expect(await restrictedAudits("P5")).toHaveLength(0);
  });
});

describe("one budget per employee, one unit per revealed number (D-066)", () => {
  it("create charges one unit per number: 6 numbers + 24 lookups exhaust the budget", async () => {
    const res = await create("P6", fresh(), [fresh(), fresh(), fresh(), fresh(), fresh()]);
    expect(res.status).toBe(201);
    await spend("P6", 24);
    const over = await lookup("P6", fresh());
    expect(over.status).toBe(429);
    expect(over.body.code).toBe("RATE_LIMITED");
    expect(Number(over.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("all-or-nothing: a request needing more units than remain gets 429, consumes nothing, writes nothing", async () => {
    await spend("P7", 26); // 4 units left
    const res = await create("P7", fresh(), [fresh(), fresh(), fresh(), fresh()]); // needs 5
    expect(res.status).toBe(429);
    expect(res.body.code).toBe("RATE_LIMITED");
    expect(await writes("P7")).toBe(0);
    // The 4 remaining units are intact: a 4-number create still fits, then the budget is spent.
    expect((await create("P7", fresh(), [fresh(), fresh(), fresh()])).status).toBe(201);
    expect((await lookup("P7", fresh())).status).toBe(429);
  });

  it("an over-budget restricted probe is refused before the check: no 409, no audit row", async () => {
    await spend("P8", 30);
    const res = await create("P8", R_PRIMARY);
    expect(res.status).toBe(429);
    expect(await restrictedAudits("P8")).toHaveLength(0);
  });

  it("update charges only numbers new to the customer; swaps and unchanged numbers are free", async () => {
    const a = fresh();
    const b = fresh();
    const mine = await create("P9", a, [b]); // 2 units
    expect(mine.status).toBe(201);
    const id = mine.body.id as string;
    // Swap primary and alternate: 0 units. Rename only: 0 units.
    expect(
      (await patch("P9", id, { expectedVersion: 1, phone: b, alternatePhones: [a] })).status,
    ).toBe(200);
    expect((await patch("P9", id, { expectedVersion: 2, displayName: "Renamed" })).status).toBe(
      200,
    );
    // Keep both, add one: 1 unit (3 used).
    expect(
      (await patch("P9", id, { expectedVersion: 3, alternatePhones: [a, fresh()] })).status,
    ).toBe(200);
    await spend("P9", 27);
    expect((await lookup("P9", fresh())).status).toBe(429);
  });

  it("a restricted 409 still costs its units", async () => {
    expect((await create("P10", R_PRIMARY, [fresh()])).status).toBe(409); // 2 units
    await spend("P10", 28);
    expect((await lookup("P10", fresh())).status).toBe(429);
  });
});

describe("concurrent duplicate creation does not bypass the audit (D-061, D-066)", () => {
  it("two simultaneous creates with one number: one 201, one 409, the restricted loser is audited", async () => {
    const n = fresh();
    const [x, y] = await Promise.all([create("P11", n), create("P12", n)]);
    expect([x.status, y.status].sort()).toEqual([201, 409]);
    const loser = x.status === 409 ? "P11" : "P12";
    const winner = loser === "P11" ? y : x;
    const loserRes = loser === "P11" ? x : y;
    expect(duplicateCustomerErrorSchema.parse(loserRes.body).existingId).toBeUndefined();
    const rows = await restrictedAudits(loser);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.entityId).toBe(winner.body.id);
  });

  it("a create that loses at the unique index (after its pre-check passed) is audited too", async () => {
    const n = fresh();
    // Hold an uncommitted insert of `n` for R: P1's pre-check cannot see it, P1's insert then waits
    // on the unique index and fails once this transaction commits.
    const c = new Client({ connectionString: DATABASE_URL });
    await c.connect();
    try {
      await c.query("BEGIN");
      await c.query(
        `INSERT INTO "CustomerPhone" (id, "organizationId", "customerId", "phoneE164", "isPrimary", position)
         VALUES (gen_random_uuid(), $1, $2, $3, NULL, 5)`,
        [org, R, n],
      );
      const before = (await restrictedAudits("P1")).length;
      const pending = create("P1", n);
      // Wait until P1's insert is blocked on our row lock, then commit.
      let blocked = false;
      for (let i = 0; i < 100 && !blocked; i++) {
        const w = await c.query(
          `SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted AND locktype = 'transactionid'`,
        );
        blocked = (w.rows[0] as { n: number }).n > 0;
        if (!blocked) await new Promise((r) => setTimeout(r, 50));
      }
      // Proves the request passed its pre-check and is waiting at the unique index.
      expect(blocked).toBe(true);
      await c.query("COMMIT");
      const res = await pending;
      expect(res.status).toBe(409);
      expect(duplicateCustomerErrorSchema.parse(res.body).existingId).toBeUndefined();
      const rows = await restrictedAudits("P1");
      expect(rows).toHaveLength(before + 1);
      expect(rows.at(-1)).toMatchObject({ entityId: R });
      expect(rows.at(-1)?.after).toEqual({ source: "create", matchedOn: "ALTERNATE", numbers: 1 });
    } finally {
      await c.end();
    }
  });
});
