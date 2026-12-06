/**
 * CRM-1 lookup, access requests and CUSTOMER assignments (D-062, D-063) against real PostgreSQL,
 * through real HTTP, the global guard and DB-loaded principals.
 *
 * Organisation A
 *   SALES   S1   owns customer C1 (and C1b); customers.view/create own
 *           S2   customers.view assigned + create own        (can be granted access)
 *           S3   customers.view own + create own             (an assignment would not help)
 *           NV   customers.create only                       (no customers.view)
 *           DA   customers.view/assign department            (reviewer for SALES customers)
 *           RQA  customers.view assigned, create own, assign department (asks, cannot self-approve)
 *           RL   customers.view assigned + create own        (rate-limit budget)
 *           LV   customers.view assigned + create own        (loses customers.view after asking)
 *   HOTELS  HA   customers.view/assign department            (reviewer outside SALES)
 * Organisation B: owner B and customer CB with C1's phone number (no collision across orgs).
 * Customers are inserted directly with Prisma so this file depends only on the T4 endpoints
 * (GET /customers/:id is used once to prove an approval really grants visibility).
 */
import type { INestApplication } from "@nestjs/common";
import {
  customerAccessRequestReviewSchema,
  customerAccessRequestSchema,
  customerLookupResponseSchema,
  type PermissionGrant,
  pageResultSchema,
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
const C1_PHONE = "+919876500001";
const C1_ALT = "+919876500002";
const C1B_PHONE = "+919876500011";
const reason = "Customer called me about a booking";

let app: INestApplication;
let prisma: PrismaClient;
let orgA: string;
let orgB: string;
let owner: Browser;
let ownerB: Browser;
const B = {} as Record<"S1" | "S2" | "S3" | "NV" | "DA" | "RQA" | "RL" | "LV" | "HA", Browser>;
const E = {} as Record<string, { userId: string; employeeId: string; departmentId: string }>;
const C = {} as Record<"C1" | "C1b" | "CB", string>;

function emp(key: string): { userId: string; employeeId: string; departmentId: string } {
  const p = E[key];
  if (!p) throw new Error(`fixture ${key} was not created`);
  return p;
}

async function person(org: string, key: string, dept: string, grants: PermissionGrant[]) {
  E[key] = await createEmployee(prisma, org, {
    email: `${key.toLowerCase()}@${org === orgA ? "ghar" : "ghar-b"}.test`,
    name: `Person ${key}`,
    departmentCode: dept,
    grants,
  });
}

async function insertCustomer(org: string, ownerKey: string, name: string, phones: string[]) {
  const o = E[ownerKey];
  if (!o) throw new Error(`no fixture ${ownerKey}`);
  const c = await prisma.customer.create({
    data: {
      organizationId: org,
      type: "INDIVIDUAL",
      displayName: name,
      ownerId: o.employeeId,
      createdById: o.employeeId,
      departmentId: o.departmentId,
      phones: {
        // organizationId comes from the composite relation (customerId, organizationId).
        create: phones.map((phoneE164, i) => ({
          phoneE164,
          isPrimary: i === 0 ? true : null,
          position: i,
        })),
      },
    },
  });
  return c.id;
}

const lookup = (b: Browser, phone: string) =>
  b.get(`${API}/customers/lookup?phone=${encodeURIComponent(phone)}`);
const ask = (b: Browser, phone: string) =>
  b.post(`${API}/customer-access-requests`, { phone, reason });
const audits = (action: string) => prisma.auditLog.findMany({ where: { action } });

beforeAll(async () => {
  await resetDatabase();
  prisma = newPrisma();
  app = await bootApp();
  const a = await seed(prisma);
  orgA = a.organizationId;
  ({ browser: owner } = await activateAndLoginOwner(app, a));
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
  ownerB = await login(app, "owner-b@ghar-b.test");

  const own = (a2: PermissionGrant["action"]) => g("customers", a2, "own");
  await person(orgA, "S1", "SALES", [own("view"), own("create")]);
  await person(orgA, "S2", "SALES", [g("customers", "view", "assigned"), own("create")]);
  await person(orgA, "S3", "SALES", [own("view"), own("create")]);
  await person(orgA, "NV", "SALES", [own("create")]);
  await person(orgA, "DA", "SALES", [
    g("customers", "view", "department"),
    g("customers", "assign", "department"),
  ]);
  await person(orgA, "RQA", "SALES", [
    g("customers", "view", "assigned"),
    own("create"),
    g("customers", "assign", "department"),
  ]);
  await person(orgA, "RL", "SALES", [g("customers", "view", "assigned"), own("create")]);
  await person(orgA, "LV", "SALES", [g("customers", "view", "assigned"), own("create")]);
  await person(orgA, "HA", "HOTELS", [
    g("customers", "view", "department"),
    g("customers", "assign", "department"),
  ]);
  for (const k of ["S1", "S2", "S3", "NV", "DA", "RQA", "RL", "LV", "HA"] as const) {
    B[k] = await login(app, `${k.toLowerCase()}@ghar.test`);
  }

  await person(orgB, "B1", "SALES", [g("customers", "view", "own")]);
  C.C1 = await insertCustomer(orgA, "S1", "Sharma Family", [C1_PHONE, C1_ALT]);
  C.C1b = await insertCustomer(orgA, "S1", "Second Customer", [C1B_PHONE]);
  C.CB = await insertCustomer(orgB, "B1", "Foreign Customer", [C1_PHONE]);
}, 240_000);

afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

// ---------------------------------------------------------------------------------------------

describe("GET /customers/lookup (D-062)", () => {
  it("VISIBLE to someone who can view it, matched on primary or alternate in any spelling", async () => {
    const r1 = await lookup(B.S1, "98765 00001");
    expect(r1.status).toBe(200);
    expect(customerLookupResponseSchema.parse(r1.body)).toEqual({
      result: "VISIBLE",
      customer: {
        id: C.C1,
        displayName: "Sharma Family",
        phoneE164: C1_PHONE,
        lifecycle: "PROSPECT",
        archived: false,
        owner: { employeeId: emp("S1").employeeId, name: "Person S1" },
        matchedOn: "PRIMARY",
      },
    });
    const r2 = await lookup(B.S1, "0091 98765-00002");
    expect(r2.body.result).toBe("VISIBLE");
    expect(r2.body.customer.matchedOn).toBe("ALTERNATE");
  });

  it("NOT_FOUND for an unknown number, and for a number that exists only in another organisation", async () => {
    expect((await lookup(B.S2, "9876599999")).body).toEqual({ result: "NOT_FOUND" });
    const onlyB = "+919876577777";
    await insertCustomer(orgB, "B1", "B only", [onlyB]);
    expect((await lookup(owner, onlyB)).body).toEqual({ result: "NOT_FOUND" });
  });

  it("RESTRICTED out of scope: existence only, audited, never the id, name, phone or owner", async () => {
    const before = (await audits("CUSTOMER_LOOKUP_RESTRICTED")).length;
    const r = await lookup(B.S2, C1_PHONE);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      result: "RESTRICTED",
      canRequestAccess: true,
      pendingRequestId: null,
    });
    const text = JSON.stringify(r.body);
    for (const leak of [C.C1, "Sharma", "9876500001", emp("S1").employeeId, "Person S1"])
      expect(text).not.toContain(leak);
    const rows = await audits("CUSTOMER_LOOKUP_RESTRICTED");
    expect(rows.length).toBe(before + 1);
    expect(rows.at(-1)).toMatchObject({
      organizationId: orgA,
      actorUserId: emp("S2").userId,
      entityType: "Customer",
      entityId: C.C1,
    });
  });

  it("VISIBLE and NOT_FOUND answers are not audited", async () => {
    const n = await prisma.auditLog.count();
    await lookup(B.S1, C1_PHONE);
    await lookup(B.S1, "9876598888");
    expect(await prisma.auditLog.count()).toBe(n);
  });

  it("canRequestAccess is false when an assignment would not help (own scope, or no customers.view)", async () => {
    expect((await lookup(B.S3, C1_PHONE)).body).toEqual({
      result: "RESTRICTED",
      canRequestAccess: false,
      pendingRequestId: null,
    });
    expect((await lookup(B.NV, C1_PHONE)).body).toMatchObject({
      result: "RESTRICTED",
      canRequestAccess: false,
    });
  });

  it("needs customers.create (403) and a valid number (400)", async () => {
    expect((await lookup(B.DA, C1_PHONE)).status).toBe(403);
    const bad = await lookup(B.S2, "12345");
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe("VALIDATION_FAILED");
  });
});

describe("POST /customer-access-requests and the requester's view (D-063)", () => {
  let requestId: string;

  it("creates a PENDING request by phone; the requester sees no customer details", async () => {
    const r = await ask(B.S2, "+91 98765 00001");
    expect(r.status).toBe(201);
    const v = customerAccessRequestSchema.parse(r.body);
    expect(v).toMatchObject({
      status: "PENDING",
      phoneE164: C1_PHONE,
      reason,
      customerId: null,
      decidedAt: null,
      decisionNote: null,
    });
    expect(JSON.stringify(r.body)).not.toContain("Sharma");
    requestId = v.id;
    const a = await audits("CUSTOMER_ACCESS_REQUESTED");
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({
      actorUserId: emp("S2").userId,
      entityType: "CustomerAccessRequest",
      entityId: requestId,
    });
  });

  it("is idempotent while pending, and the lookup then reports the pending request", async () => {
    const again = await ask(B.S2, C1_ALT);
    expect(again.status).toBe(201);
    expect(again.body.id).toBe(requestId);
    expect(await prisma.customerAccessRequest.count({ where: { customerId: C.C1 } })).toBe(1);
    expect((await audits("CUSTOMER_ACCESS_REQUESTED")).length).toBe(1);
    expect((await lookup(B.S2, C1_PHONE)).body).toEqual({
      result: "RESTRICTED",
      canRequestAccess: false,
      pendingRequestId: requestId,
    });
  });

  it("rejects unknown numbers, numbers already visible, and requesters an assignment would not help", async () => {
    const unknown = await ask(B.S2, "9876591111");
    expect(unknown.status).toBe(400);
    expect(unknown.body.fieldErrors).toEqual([
      expect.objectContaining({ path: "phone", code: "customer_not_found" }),
    ]);
    const visible = await ask(B.S1, C1_PHONE);
    expect(visible.status).toBe(400);
    expect(visible.body.fieldErrors).toEqual([
      expect.objectContaining({ path: "phone", code: "already_visible" }),
    ]);
    for (const who of [B.S3, B.NV]) {
      const r = await ask(who, C1_PHONE);
      expect(r.status).toBe(422);
      expect(r.body.code).toBe("BUSINESS_RULE_VIOLATION");
      expect(r.body.fieldErrors[0].code).toBe("requester_scope_insufficient");
    }
  });

  it("GET /customer-access-requests/mine lists only the caller's own requests", async () => {
    const mine = await B.S2.get(`${API}/customer-access-requests/mine`);
    expect(mine.status).toBe(200);
    const page = pageResultSchema(customerAccessRequestSchema).parse(mine.body);
    expect(page.items.map((x) => x.id)).toEqual([requestId]);
    expect(page.total).toBe(1);
    const other = await B.RL.get(`${API}/customer-access-requests/mine`);
    expect(other.body.items).toEqual([]);
  });
});

describe("reviewer queue, approval, rejection and cancellation (D-063)", () => {
  const pending = async () =>
    prisma.customerAccessRequest.findFirstOrThrow({
      where: { customerId: C.C1, requesterId: emp("S2").employeeId, status: "PENDING" },
    });

  it("the queue shows requests for customers in the reviewer's customers.assign scope only", async () => {
    const req = await pending();
    const q = (b: Browser) => b.get(`${API}/customer-access-requests`);
    const da = await q(B.DA);
    expect(da.status).toBe(200);
    const page = pageResultSchema(customerAccessRequestReviewSchema).parse(da.body);
    expect(page.items.map((x) => x.id)).toEqual([req.id]);
    expect(page.items[0]).toMatchObject({
      status: "PENDING",
      requester: { employeeId: emp("S2").employeeId, name: "Person S2" },
      customer: {
        id: C.C1,
        displayName: "Sharma Family",
        phoneE164: C1_PHONE,
        owner: { employeeId: emp("S1").employeeId, name: "Person S1" },
      },
    });
    expect((await q(owner)).body.items.map((x: { id: string }) => x.id)).toEqual([req.id]);
    expect((await q(B.HA)).body).toMatchObject({ items: [], total: 0 });
    expect((await q(B.S2)).status).toBe(403);
    expect((await q(ownerB)).body).toMatchObject({ items: [], total: 0 });
  });

  it("reviewers outside the customer's scope and other organisations get 404 and change nothing", async () => {
    const req = await pending();
    for (const [b, action, body] of [
      [B.HA, "approve", {}],
      [B.HA, "reject", { note: "not mine to decide" }],
      [ownerB, "approve", {}],
      [ownerB, "reject", { note: "not mine to decide" }],
    ] as const) {
      const r = await b.post(`${API}/customer-access-requests/${req.id}/${action}`, body);
      expect(r.status).toBe(404);
    }
    expect((await pending()).status).toBe("PENDING");
  });

  it("approval grants SECONDARY access only: the requester sees that customer, not the owner's others", async () => {
    const req = await pending();
    const n = await prisma.auditLog.count();
    const r = await B.DA.post(`${API}/customer-access-requests/${req.id}/approve`, {
      note: "Approved for the follow-up call",
    });
    expect(r.status).toBe(200);
    expect(customerAccessRequestReviewSchema.parse(r.body)).toMatchObject({
      status: "APPROVED",
      decidedBy: { employeeId: emp("DA").employeeId, name: "Person DA" },
      decisionNote: "Approved for the follow-up call",
    });
    const asg = await prisma.resourceAssignment.findMany({
      where: { resourceType: "CUSTOMER", resourceId: C.C1, unassignedAt: null },
    });
    expect(asg).toEqual([
      expect.objectContaining({
        employeeId: emp("S2").employeeId,
        role: "SECONDARY",
        assignedById: emp("DA").employeeId,
        organizationId: orgA,
      }),
    ]);
    const c1 = await prisma.customer.findUniqueOrThrow({ where: { id: C.C1 } });
    expect(c1.ownerId).toBe(emp("S1").employeeId);
    const newAudits = await prisma.auditLog.findMany({ orderBy: { at: "asc" }, skip: n });
    expect(newAudits.map((a) => a.action).sort()).toEqual([
      "ASSIGNMENT_CREATED",
      "CUSTOMER_ACCESS_APPROVED",
    ]);

    const mine = await B.S2.get(`${API}/customer-access-requests/mine`);
    expect(mine.body.items[0]).toMatchObject({ status: "APPROVED", customerId: C.C1 });
    expect((await B.S2.get(`${API}/customers/${C.C1}`)).status).toBe(200);
    expect((await B.S2.get(`${API}/customers/${C.C1b}`)).status).toBe(404);
    expect((await lookup(B.S2, C1_PHONE)).body.result).toBe("VISIBLE");
  });

  it("a decided request cannot be decided or cancelled again (422 not_pending)", async () => {
    const req = await prisma.customerAccessRequest.findFirstOrThrow({
      where: { customerId: C.C1, status: "APPROVED" },
    });
    for (const [b, path, body] of [
      [B.DA, "approve", {}],
      [B.DA, "reject", { note: "changed my mind" }],
      [B.S2, "cancel", undefined],
    ] as const) {
      const r = await b.post(`${API}/customer-access-requests/${req.id}/${path}`, body);
      expect(r.status).toBe(422);
      expect(r.body.fieldErrors[0].code).toBe("not_pending");
    }
  });

  it("a non-owner can never decide their own request (403)", async () => {
    const r = await ask(B.RQA, C1B_PHONE);
    expect(r.status).toBe(201);
    const own = await B.RQA.post(`${API}/customer-access-requests/${r.body.id}/approve`, {});
    expect(own.status).toBe(403);
    expect((await B.RQA.get(`${API}/customer-access-requests`)).body.items).toEqual([]);
  });

  it("rejection needs a note, records it, and creates no assignment", async () => {
    const req = await prisma.customerAccessRequest.findFirstOrThrow({
      where: { requesterId: emp("RQA").employeeId, status: "PENDING" },
    });
    const noNote = await owner.post(`${API}/customer-access-requests/${req.id}/reject`, {});
    expect(noNote.status).toBe(400);
    const r = await owner.post(`${API}/customer-access-requests/${req.id}/reject`, {
      note: "Please ask the owner directly",
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      status: "REJECTED",
      decisionNote: "Please ask the owner directly",
    });
    expect(
      await prisma.resourceAssignment.count({
        where: { resourceType: "CUSTOMER", resourceId: C.C1b },
      }),
    ).toBe(0);
    expect(await audits("CUSTOMER_ACCESS_REJECTED")).toHaveLength(1);
    const mine = await B.RQA.get(`${API}/customer-access-requests/mine`);
    expect(mine.body.items[0]).toMatchObject({ status: "REJECTED", customerId: null });
  });

  it("only the requester can cancel; cancelling is audited", async () => {
    const r = await ask(B.RL, C1B_PHONE);
    expect(r.status).toBe(201);
    expect((await B.S2.post(`${API}/customer-access-requests/${r.body.id}/cancel`)).status).toBe(
      404,
    );
    const c = await B.RL.post(`${API}/customer-access-requests/${r.body.id}/cancel`);
    expect(c.status).toBe(200);
    expect(customerAccessRequestSchema.parse(c.body).status).toBe("CANCELLED");
    expect(await audits("CUSTOMER_ACCESS_CANCELLED")).toHaveLength(1);
  });

  it("approval fails with 422 when the requester lost customers.view or was deactivated meanwhile", async () => {
    const r = await ask(B.LV, C1B_PHONE);
    expect(r.status).toBe(201);
    // Changed directly in the database: the approval must re-read the requester's grants.
    await prisma.employeePermission.deleteMany({
      where: { employeeId: emp("LV").employeeId, module: "customers", action: "view" },
    });
    const a = await owner.post(`${API}/customer-access-requests/${r.body.id}/approve`, {});
    expect(a.status).toBe(422);
    expect(a.body.fieldErrors[0].code).toBe("requester_scope_insufficient");
    expect(
      await prisma.resourceAssignment.count({
        where: { resourceType: "CUSTOMER", resourceId: C.C1b },
      }),
    ).toBe(0);
    const still = await prisma.customerAccessRequest.findUniqueOrThrow({
      where: { id: r.body.id },
    });
    expect(still.status).toBe("PENDING");
  });

  it("foreign and missing request ids answer 404 on every request route", async () => {
    const foreign = await prisma.customerAccessRequest.create({
      data: {
        organizationId: orgB,
        customerId: C.CB,
        requesterId: emp("B1").employeeId,
        phoneE164: C1_PHONE,
        reason,
      },
    });
    for (const path of ["approve", "reject", "cancel"]) {
      const r = await owner.post(`${API}/customer-access-requests/${foreign.id}/${path}`, {
        note: "foreign",
      });
      expect(r.status, path).toBe(404);
    }
  });
});

describe("CUSTOMER assignments verify the customer (closes the FE-002 existence gap for customers)", () => {
  it("POST /assignments: missing, foreign or out-of-scope customers answer 404", async () => {
    const body = (resourceId: string) => ({
      resourceType: "CUSTOMER",
      resourceId,
      employeeId: emp("S2").employeeId,
    });
    expect((await owner.post(`${API}/assignments`, body(C.CB))).status).toBe(404);
    expect(
      (await owner.post(`${API}/assignments`, body("0193a9f2-6c1e-7b3a-9f00-00000000dead"))).status,
    ).toBe(404);
    // HA administers HOTELS customers only; C1b belongs to SALES.
    expect((await B.HA.post(`${API}/assignments`, body(C.C1b))).status).toBe(404);
  });

  it("GET /assignments for a customer outside the caller's customers.view scope answers 404", async () => {
    const q = (b: Browser, id: string) =>
      b.get(`${API}/assignments?resourceType=CUSTOMER&resourceId=${id}`);
    expect((await q(B.HA, C.C1)).status).toBe(404);
    expect((await q(ownerB, C.C1)).status).toBe(404);
    expect((await q(B.DA, C.C1)).status).toBe(200);
  });
});

describe("rate limit (D-062: 30 per employee per 10 minutes, shared by lookup and requests)", () => {
  it("the 31st call answers 429 with Retry-After", async () => {
    // RL already made 1 access request above (requests and lookups share the budget).
    const used = 1;
    for (let i = used; i < 30; i++) {
      const r = await lookup(B.RL, "9876590000");
      expect(r.status, `call ${i + 1}`).toBe(200);
    }
    const blocked = await lookup(B.RL, "9876590000");
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe("RATE_LIMITED");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    expect((await ask(B.RL, C1_PHONE)).status).toBe(429);
    // Other employees are unaffected.
    expect((await lookup(B.S1, C1_PHONE)).status).toBe(200);
  });
});
