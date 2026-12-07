/**
 * G2 (D-067): owner candidates for the customer owner picker, without employees.view.
 *   GET /customers/:id/transfer-candidates  [customers.assign, the customer in the caller's assign scope]
 *   GET /customers/owner-candidates         [customers.assign] (owner on create)
 * Only employees the caller may hand a customer to (D-050, D-064), minimum data, and every rule is
 * checked again by POST /customers/:id/owner and POST /customers.
 *
 * Organisation A
 *   SALES   DA   customers.view/assign department + create own (delegated reviewer, no employees.view)
 *           AA   customers.view all + assign all (no employees.view)
 *           S1   customers.view own: owner of C
 *           S2   customers.view own                       eligible
 *           S3   customers.view own                       eligible, suspended during a test
 *           NOA  customers.view all, no assign            eligible as owner, cannot call (403)
 *           NOV  customers.create only                    not eligible (no customers.view)
 *           SUS  customers.view own, user SUSPENDED      not eligible
 *   HOTELS  H1   customers.view own: owner of CH          eligible only for assign scope all
 * Organisation B: B1 customers.view own, customer CB.
 */
import type { INestApplication } from "@nestjs/common";
import {
  customerDetailSchema,
  OWNER_CANDIDATE_KEYS,
  ownerCandidateListSchema,
  type PermissionGrant,
} from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runSeed } from "../../src/db/seed";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { DATABASE_URL, newPrisma, resetDatabase } from "./support/db";
import {
  activateAndLoginOwner,
  bootApp,
  createEmployee,
  g,
  login,
  PASSWORD,
  seed,
  tokenFrom,
} from "./support/fixtures";
import { Browser } from "./support/http";

const API = "/api/v1";
const reason = "Handing over the account";
const MISSING = "0193a9f2-6c1e-7b3a-9f00-0000000000ff";

let app: INestApplication;
let prisma: PrismaClient;
let orgA: string;
let orgB: string;
let owner: Browser;
const B = {} as Record<string, Browser>;
const E = {} as Record<string, { userId: string; employeeId: string; departmentId: string }>;
const C = {} as Record<"C" | "CH" | "CB", string>;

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
async function person(org: string, key: string, dept: string, grants: PermissionGrant[]) {
  E[key] = await createEmployee(prisma, org, {
    email: `${key.toLowerCase()}@${org === orgA ? "ghar" : "ghar-b"}.test`,
    name: `Person ${key}`,
    departmentCode: dept,
    grants,
  });
}
let phoneSeq = 0;
async function insertCustomer(org: string, ownerKey: string, name: string) {
  const o = emp(ownerKey);
  const c = await prisma.customer.create({
    data: {
      organizationId: org,
      type: "INDIVIDUAL",
      displayName: name,
      ownerId: o.employeeId,
      createdById: o.employeeId,
      departmentId: o.departmentId,
      phones: {
        create: [{ phoneE164: `+91639003${String(phoneSeq++).padStart(4, "0")}`, isPrimary: true }],
      },
    },
  });
  return c.id;
}

const transferCandidates = (key: string, id: string, query = "") =>
  br(key).get(`${API}/customers/${id}/transfer-candidates${query}`);
const ownerCandidates = (key: string, query = "") =>
  br(key).get(`${API}/customers/owner-candidates${query}`);
const ids = (body: unknown) => ownerCandidateListSchema.parse(body).items.map((i) => i.employeeId);
const transfer = async (key: string, customerId: string, toKey: string) => {
  const cur = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
  return br(key).post(`${API}/customers/${customerId}/owner`, {
    employeeId: emp(toKey).employeeId,
    reason,
    expectedVersion: cur.version,
  });
};

beforeAll(async () => {
  await resetDatabase();
  prisma = newPrisma();
  app = await bootApp();
  const a = await seed(prisma);
  orgA = a.organizationId;
  ({ browser: owner } = await activateAndLoginOwner(app, a));
  B.OWNER = owner;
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
  const activateB = await new Browser(app).post(`${API}/auth/activate`, {
    token: tokenFrom(b.activationUrl ?? ""),
    password: PASSWORD,
  });
  if (activateB.status !== 200) throw new Error(`org B activation failed: ${activateB.status}`);

  const viewOwn = g("customers", "view", "own");
  await person(orgA, "DA", "SALES", [
    g("customers", "view", "department"),
    g("customers", "assign", "department"),
    g("customers", "create", "own"),
  ]);
  await person(orgA, "AA", "SALES", [
    g("customers", "view", "all"),
    g("customers", "assign", "all"),
  ]);
  for (const k of ["S1", "S2", "S3", "SUS"]) await person(orgA, k, "SALES", [viewOwn]);
  await person(orgA, "NOA", "SALES", [g("customers", "view", "all")]);
  await person(orgA, "NOV", "SALES", [g("customers", "create", "own")]);
  await person(orgA, "H1", "HOTELS", [viewOwn]);
  for (const k of ["DA", "AA", "NOA", "NOV", "S2"])
    B[k] = await login(app, `${k.toLowerCase()}@ghar.test`);
  await prisma.user.update({ where: { id: emp("SUS").userId }, data: { status: "SUSPENDED" } });

  await person(orgB, "B1", "SALES", [viewOwn]);
  C.C = await insertCustomer(orgA, "S1", "Sharma Family");
  C.CH = await insertCustomer(orgA, "H1", "Hotel Side Customer");
  C.CB = await insertCustomer(orgB, "B1", "Foreign Customer");
}, 240_000);

afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

describe("GET /customers/:id/transfer-candidates", () => {
  it("department-scoped assigner: only eligible colleagues of their departments, never themselves or the current owner", async () => {
    const res = await transferCandidates("DA", C.C);
    expect(res.status).toBe(200);
    const got = ids(res.body);
    for (const k of ["S2", "S3", "AA", "NOA"]) expect(got).toContain(emp(k).employeeId);
    for (const k of ["S1", "DA", "NOV", "SUS", "H1", "B1"])
      expect(got).not.toContain(emp(k).employeeId);
  });

  it("returns only id, name and department name: no email, status or permissions", async () => {
    const res = await transferCandidates("DA", C.C);
    const page = ownerCandidateListSchema.parse(res.body);
    for (const item of page.items)
      expect(Object.keys(item).sort()).toEqual([...OWNER_CANDIDATE_KEYS].sort());
    const s2 = page.items.find((i) => i.employeeId === emp("S2").employeeId);
    expect(s2).toEqual({
      employeeId: emp("S2").employeeId,
      name: "Person S2",
      departmentName: expect.any(String),
    });
    expect(JSON.stringify(res.body)).not.toMatch(/@ghar\.test|SUSPENDED|ACTIVE|customers\./);
  });

  it("needs no employees.view: the caller still cannot read the employee directory", async () => {
    expect((await transferCandidates("DA", C.C)).status).toBe(200);
    expect((await br("DA").get(`${API}/employees`)).status).toBe(403);
    expect((await transferCandidates("AA", C.C)).status).toBe(200);
    expect((await br("AA").get(`${API}/employees`)).status).toBe(403);
  });

  it("assign scope all: colleagues of every department", async () => {
    const got = ids((await transferCandidates("AA", C.C)).body);
    for (const k of ["S2", "H1", "DA", "NOA"]) expect(got).toContain(emp(k).employeeId);
    for (const k of ["S1", "AA", "NOV", "SUS", "B1"]) expect(got).not.toContain(emp(k).employeeId);
  });

  it("the organisation owner may take the customer themselves", async () => {
    const res = await transferCandidates("OWNER", C.C);
    expect(res.status).toBe(200);
    const page = ownerCandidateListSchema.parse(res.body);
    expect(page.items.map((i) => i.name)).toContain("Owner");
    expect(page.items.map((i) => i.employeeId)).not.toContain(emp("S1").employeeId);
  });

  it("without customers.assign → 403 naming the permission", async () => {
    for (const k of ["NOA", "NOV", "S2"]) {
      const res = await transferCandidates(k, C.C);
      expect(res.status).toBe(403);
      expect(res.body.requiredPermission).toBe("customers.assign");
    }
  });

  it("a customer outside the caller's assign scope, foreign, missing or malformed → the same 404", async () => {
    const bodies = [];
    for (const id of [C.CH, C.CB, MISSING, "not-a-uuid"]) {
      const res = await transferCandidates("DA", id);
      expect(res.status).toBe(404);
      bodies.push({ ...res.body, instance: undefined, correlationId: undefined });
    }
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
  });

  it("q narrows by name and pages carry the matching total; unknown parameters cannot widen", async () => {
    const one = ownerCandidateListSchema.parse(
      (await transferCandidates("DA", C.C, "?q=person%20s2")).body,
    );
    expect(one.items.map((i) => i.employeeId)).toEqual([emp("S2").employeeId]);
    expect(one.total).toBe(1);
    const all = ownerCandidateListSchema.parse((await transferCandidates("DA", C.C)).body);
    const paged = ownerCandidateListSchema.parse(
      (await transferCandidates("DA", C.C, "?pageSize=1&page=2")).body,
    );
    expect(paged.total).toBe(all.total);
    expect(paged.items).toEqual([all.items[1]]);
    for (const q of ["?departmentId=" + emp("H1").departmentId, "?includeInactive=true"]) {
      expect((await transferCandidates("DA", C.C, q)).status).toBe(400);
    }
  });
});

describe("the list and the transfer agree, and the transfer re-checks everything", () => {
  it("every listed employee is accepted by POST /owner; every unlisted kind is refused with invalid_owner", async () => {
    const listed = ids((await transferCandidates("DA", C.C)).body);
    for (const k of ["S2", "AA", "NOA"]) {
      expect(listed).toContain(emp(k).employeeId);
      const c = await insertCustomer(orgA, "S1", `Accept ${k}`);
      const res = await transfer("DA", c, k);
      expect(res.status).toBe(200);
      expect(customerDetailSchema.parse(res.body).owner.employeeId).toBe(emp(k).employeeId);
    }
    for (const k of ["NOV", "SUS", "H1", "B1"]) {
      expect(listed).not.toContain(emp(k).employeeId);
      const c = await insertCustomer(orgA, "S1", `Refuse ${k}`);
      const res = await transfer("DA", c, k);
      expect(res.status).toBe(400);
      expect(res.body.fieldErrors).toEqual([
        expect.objectContaining({ path: "employeeId", code: "invalid_owner" }),
      ]);
    }
  });

  it("an employee listed a moment ago is refused once they are suspended", async () => {
    expect(ids((await transferCandidates("DA", C.C)).body)).toContain(emp("S3").employeeId);
    await prisma.user.update({ where: { id: emp("S3").userId }, data: { status: "SUSPENDED" } });
    try {
      expect(ids((await transferCandidates("DA", C.C)).body)).not.toContain(emp("S3").employeeId);
      const res = await transfer("DA", C.C, "S3");
      expect(res.status).toBe(400);
      expect(res.body.fieldErrors[0].code).toBe("invalid_owner");
    } finally {
      await prisma.user.update({ where: { id: emp("S3").userId }, data: { status: "ACTIVE" } });
    }
  });
});

describe("GET /customers/owner-candidates (owner on create)", () => {
  it("same eligibility, no current owner to exclude; a listed employee can be named on create", async () => {
    const res = await ownerCandidates("DA");
    expect(res.status).toBe(200);
    const got = ids(res.body);
    for (const k of ["S1", "S2", "AA", "NOA"]) expect(got).toContain(emp(k).employeeId);
    for (const k of ["DA", "NOV", "SUS", "H1", "B1"]) expect(got).not.toContain(emp(k).employeeId);
    const created = await br("DA").post(`${API}/customers`, {
      type: "INDIVIDUAL",
      displayName: "Created for S1",
      phone: "+916390039999",
      ownerEmployeeId: emp("S1").employeeId,
    });
    expect(created.status).toBe(201);
    expect(customerDetailSchema.parse(created.body).owner.employeeId).toBe(emp("S1").employeeId);
  });

  it("an owner listed on the create form who becomes ineligible before Save is refused; the default owner still works", async () => {
    const s3 = emp("S3");
    const create = (phone: string, ownerKey?: string) =>
      br("DA").post(`${API}/customers`, {
        type: "INDIVIDUAL",
        displayName: `Ineligible owner ${phone}`,
        phone,
        ...(ownerKey ? { ownerEmployeeId: emp(ownerKey).employeeId } : {}),
      });
    const listed = async () => ids((await ownerCandidates("DA", "?pageSize=100")).body);
    const viewGrant = await prisma.employeePermission.findUniqueOrThrow({
      where: {
        employeeId_module_action: {
          employeeId: s3.employeeId,
          module: "customers",
          action: "view",
        },
      },
    });
    const sales = s3.departmentId;
    const hotels = emp("H1").departmentId;
    const reasons: { name: string; apply: () => Promise<unknown>; undo: () => Promise<unknown> }[] =
      [
        {
          name: "suspended",
          apply: () =>
            prisma.user.update({ where: { id: s3.userId }, data: { status: "SUSPENDED" } }),
          undo: () => prisma.user.update({ where: { id: s3.userId }, data: { status: "ACTIVE" } }),
        },
        {
          name: "customers.view revoked",
          apply: () =>
            prisma.employeePermission.delete({
              where: {
                employeeId_module_action: {
                  employeeId: s3.employeeId,
                  module: "customers",
                  action: "view",
                },
              },
            }),
          undo: () => prisma.employeePermission.create({ data: viewGrant }),
        },
        {
          name: "moved out of the assigner's departments",
          apply: () =>
            prisma.employee.update({
              where: { id: s3.employeeId },
              data: { primaryDepartmentId: hotels },
            }),
          undo: () =>
            prisma.employee.update({
              where: { id: s3.employeeId },
              data: { primaryDepartmentId: sales },
            }),
        },
      ];
    let n = 0;
    for (const r of reasons) {
      const phone = `+91639004${String(++n).padStart(4, "0")}`;
      expect(await listed(), r.name).toContain(s3.employeeId);
      await r.apply();
      try {
        expect(await listed(), r.name).not.toContain(s3.employeeId);
        const res = await create(phone, "S3");
        expect(res.status, r.name).toBe(400);
        expect(res.body.fieldErrors, r.name).toEqual([
          expect.objectContaining({ path: "ownerEmployeeId", code: "invalid_owner" }),
        ]);
        const stored = await prisma.customerPhone.count({
          where: { organizationId: orgA, phoneE164: phone },
        });
        expect(stored, `${r.name}: nothing written`).toBe(0);
      } finally {
        await r.undo();
      }
    }
    // Retrying without a picked owner creates the customer with the caller as owner (D-064).
    const retry = await create("+916390049999");
    expect(retry.status).toBe(201);
    expect(customerDetailSchema.parse(retry.body).owner.employeeId).toBe(emp("DA").employeeId);
  });

  it("without customers.assign → 403; other organisations never appear", async () => {
    expect((await ownerCandidates("NOV")).status).toBe(403);
    expect((await ownerCandidates("NOA")).status).toBe(403);
    const all = ids((await ownerCandidates("AA", "?pageSize=100")).body);
    expect(all).not.toContain(emp("B1").employeeId);
    const bEmployees = await prisma.employee.findMany({
      where: { organizationId: orgB },
      select: { id: true },
    });
    for (const e of bEmployees) expect(all).not.toContain(e.id);
  });
});
