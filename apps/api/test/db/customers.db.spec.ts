/**
 * CRM-1 customers CRUD (CRM-1 task 3; contract packages/contracts/src/customers.ts) against real
 * PostgreSQL, through real HTTP, the global guard and DB-loaded principals. Written test-first: every
 * route answers 404 until the customers module exists.
 *
 * World (organisation A):
 *   OWNER   organisation owner, ADMIN department
 *   S1, S2  SALES; create all; view, edit and delete own
 *   D1      SALES; create all; view and assign department
 *   A1      HOTELS; create all; view, edit, delete and assign all
 *   VW      SALES; create all; view all; edit, delete and assign own (sees others' customers, changes none)
 *   NOVIEW  SALES; no grants, so no customers.view and never a valid owner
 * Organisation B: one customer owned by its seeded employee, used for foreign-organisation ids.
 *
 * The database is reset once per file, so every test uses its own phone numbers.
 */
import { randomUUID } from "node:crypto";
import type { INestApplication } from "@nestjs/common";
import {
  customerDetailSchema,
  customerSummarySchema,
  duplicateCustomerErrorSchema,
  pageResultSchema,
  type CustomerDetail,
  type PermissionGrant,
} from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runSeed } from "../../src/db/seed";
import type { Prisma, PrismaClient } from "../../src/generated/prisma/client";
import { DATABASE_URL, newPrisma, resetDatabase } from "./support/db";
import {
  activateAndLoginOwner,
  bootApp,
  createEmployee,
  g,
  login,
  OWNER_EMAIL,
  seed,
} from "./support/fixtures";
import type { Browser } from "./support/http";

const BASE = "/api/v1/customers";
const pageSchema = pageResultSchema(customerSummarySchema);
type PageBody = ReturnType<typeof pageSchema.parse>;

type WhoKey = "OWNER" | "S1" | "S2" | "D1" | "A1" | "VW" | "RO" | "NOVIEW" | "CO" | "AS";
interface Who {
  browser: Browser;
  userId: string;
  employeeId: string;
  departmentId: string;
}

let app: INestApplication;
let prisma: PrismaClient;
let orgA: string;
let orgB: string;
let foreignCustomerId: string;
let owner: Browser;
const W = {} as Record<WhoKey, Who>;
const SALES = "SALES";

/** Minimal valid create body for a person (INDIVIDUAL). */
function person(displayName: string, phone: string, extra: Record<string, unknown> = {}) {
  return { type: "INDIVIDUAL", displayName, phone, ...extra };
}

async function hire(
  key: Exclude<WhoKey, "OWNER">,
  departmentCode: string,
  grants: PermissionGrant[],
): Promise<void> {
  const email = `${key.toLowerCase()}@a.test`;
  const emp = await createEmployee(prisma, orgA, {
    email,
    name: `Emp ${key}`,
    departmentCode,
    grants,
  });
  W[key] = { ...emp, browser: await login(app, email) };
}

/** POST /customers as the given employee. Returns the raw response. */
function createAs(who: WhoKey, body: unknown) {
  return W[who].browser.post(BASE, body);
}

/** POST /customers as the given employee, asserting 201, and parsing the detail. */
async function createOk(who: WhoKey, body: unknown): Promise<CustomerDetail> {
  const r = await createAs(who, body);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return customerDetailSchema.parse(r.body);
}

async function detail(who: WhoKey, id: string): Promise<CustomerDetail> {
  const r = await W[who].browser.get(`${BASE}/${id}`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return customerDetailSchema.parse(r.body);
}

/** GET /customers (one page of up to 100) as the given employee, parsed. */
async function listPage(who: WhoKey, query = ""): Promise<PageBody> {
  const r = await W[who].browser.get(`${BASE}?pageSize=100${query ? `&${query}` : ""}`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return pageSchema.parse(r.body);
}

/** Every audit row for one customer, oldest first. */
function auditFor(entityId: string) {
  return prisma.auditLog.findMany({
    where: { entityType: "Customer", entityId },
    orderBy: { at: "asc" },
  });
}

/** The visible list for a caller equals the customers the given rule selects in the database. */
async function expectVisible(who: WhoKey, where: Prisma.CustomerWhereInput): Promise<PageBody> {
  const page = await listPage(who);
  const expected = (await prisma.customer.findMany({ where, select: { id: true } })).map(
    (c) => c.id,
  );
  expect(page.total).toBe(expected.length);
  expect(page.items.map((i) => i.id).sort()).toEqual([...expected].sort());
  return page;
}

beforeAll(async () => {
  await resetDatabase();
  prisma = newPrisma();
  app = await bootApp();
  const a = await seed(prisma);
  orgA = a.organizationId;
  ({ browser: owner } = await activateAndLoginOwner(app, a));

  const ownerUser = await prisma.user.findFirstOrThrow({
    where: { organizationId: orgA, email: OWNER_EMAIL },
  });
  const ownerEmp = await prisma.employee.findUniqueOrThrow({ where: { userId: ownerUser.id } });
  W.OWNER = {
    browser: owner,
    userId: ownerUser.id,
    employeeId: ownerEmp.id,
    departmentId: ownerEmp.primaryDepartmentId ?? "",
  };

  const create = g("customers", "create", "all");
  const ownOnly = [
    create,
    g("customers", "view", "own"),
    g("customers", "edit", "own"),
    g("customers", "delete", "own"),
  ];
  await hire("S1", SALES, ownOnly);
  await hire("S2", SALES, ownOnly);
  await hire("D1", SALES, [
    create,
    g("customers", "view", "department"),
    g("customers", "assign", "department"),
  ]);
  await hire("A1", "HOTELS", [
    create,
    g("customers", "view", "all"),
    g("customers", "edit", "all"),
    g("customers", "delete", "all"),
    g("customers", "assign", "all"),
  ]);
  await hire("VW", SALES, [
    create,
    g("customers", "view", "all"),
    g("customers", "edit", "own"),
    g("customers", "delete", "own"),
    g("customers", "assign", "own"),
  ]);
  await hire("RO", SALES, [g("customers", "view", "all")]);
  await hire("NOVIEW", SALES, []);
  await hire("CO", SALES, [create]);
  await hire("AS", SALES, [create, g("customers", "view", "assigned")]);

  // Organisation B: its own owner and one customer, reachable only by id.
  const b = await runSeed(prisma, {
    DATABASE_URL,
    APP_ORIGIN: "http://localhost:5173",
    SEED_ORG_LEGAL_NAME: "Other Travels (test)",
    SEED_ORG_TRADE_NAME: "Other Travels",
    SEED_OWNER_EMAIL: "owner@b.test",
    SEED_OWNER_NAME: "B Owner",
    SEED_BUSINESS_STRUCTURE: "SOLE_PROPRIETORSHIP",
  });
  orgB = b.organizationId;
  const bEmployee = await prisma.employee.findFirstOrThrow({ where: { organizationId: orgB } });
  foreignCustomerId = (
    await prisma.customer.create({
      data: {
        organizationId: orgB,
        type: "INDIVIDUAL",
        displayName: "Other organisation customer",
        ownerId: bEmployee.id,
        createdById: bEmployee.id,
        phones: {
          create: {
            phoneE164: "+919876500950",
            isPrimary: true,
            position: 0,
          },
        },
      },
    })
  ).id;
}, 120_000);

afterAll(async () => {
  await app?.close();
  await prisma?.$disconnect();
});

describe("customers CRUD", () => {
  it("create → 201, detail matches customerDetailSchema, creator is owner, department = owner's primary", async () => {
    const r = await createAs(
      "S1",
      person("Asha Verma", "9876500001", {
        email: "Asha.Verma@Example.test",
        city: "Jaipur",
        source: "WALK_IN",
        tags: ["vip"],
      }),
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const c = customerDetailSchema.parse(r.body);
    expect(c).toMatchObject({
      type: "INDIVIDUAL",
      displayName: "Asha Verma",
      phoneE164: "+919876500001",
      alternatePhones: [],
      email: "asha.verma@example.test",
      lifecycle: "PROSPECT",
      archived: false,
      version: 1,
      tags: ["vip"],
      departmentId: W.S1.departmentId,
    });
    expect(c.owner.employeeId).toBe(W.S1.employeeId);
    expect(c.createdBy?.employeeId).toBe(W.S1.employeeId);
    // S1 holds edit and delete at own scope, but no customers.assign, so no transfer_owner.
    expect(c.allowedActions).toEqual(["edit", "archive"]);
    expect(c.allowedActions).not.toContain("restore");

    const fetched = await detail("S1", c.id);
    expect(fetched).toEqual(c);
  });

  describe("phone numbers", () => {
    it("same number as primary or alternate in any spelling → 409 DUPLICATE_RECORD phone_in_use", async () => {
      await createOk("S1", person("Duplicate target", "98765 43210"));
      for (const spelling of ["98765 43210", "+91 98765-43210", "09876543210"]) {
        const r = await createAs("S1", person("Second entry", spelling));
        expect(r.status, spelling).toBe(409);
        const problem = duplicateCustomerErrorSchema.parse(r.body);
        expect(problem.fieldErrors[0]).toMatchObject({ path: "phone", code: "phone_in_use" });
      }

      // A number that is an alternate of an existing customer.
      await createOk(
        "S1",
        person("Has alternate", "9876500011", { alternatePhones: ["9876500012"] }),
      );
      const asPrimary = await createAs("S1", person("New primary", "9876500012"));
      expect(asPrimary.status).toBe(409);
      expect(duplicateCustomerErrorSchema.parse(asPrimary.body).fieldErrors[0]).toMatchObject({
        path: "phone",
        code: "phone_in_use",
      });

      // An existing primary given as an alternate of a new customer, in another spelling.
      const asAlternate = await createAs(
        "S1",
        person("New with alternate", "9876500013", { alternatePhones: ["+91 98765 43210"] }),
      );
      expect(asAlternate.status).toBe(409);
      expect(duplicateCustomerErrorSchema.parse(asAlternate.body).fieldErrors[0]).toMatchObject({
        path: "alternatePhones.0",
        code: "phone_in_use",
      });
    });

    it("existingId: present for a caller who can view the existing customer, absent otherwise", async () => {
      const existing = await createOk("S1", person("Visible to owner", "9876500021"));
      const byOwner = await createAs("S1", person("Copy", "+91 98765-00021"));
      expect(byOwner.status).toBe(409);
      expect(duplicateCustomerErrorSchema.parse(byOwner.body).existingId).toBe(existing.id);

      // D1 views the SALES department, where the existing customer lives.
      const byDept = await createAs("D1", person("Copy", "09876500021"));
      expect(duplicateCustomerErrorSchema.parse(byDept.body).existingId).toBe(existing.id);

      // S2 can neither view nor own the customer: the id is withheld.
      const byOther = await createAs("S2", person("Copy", "9876500021"));
      expect(byOther.status).toBe(409);
      expect(byOther.body).not.toHaveProperty("existingId");
    });

    it("concurrent create with one number → one 201 and one 409", async () => {
      const [a, b] = await Promise.all([
        createAs("S1", person("Race one", "9876500801")),
        createAs("S1", person("Race two", "+91 98765-00801")),
      ]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      const loser = a.status === 409 ? a : b;
      expect(duplicateCustomerErrorSchema.parse(loser.body).fieldErrors[0]).toMatchObject({
        code: "phone_in_use",
      });
      const rows = await prisma.customerPhone.count({
        where: { organizationId: orgA, phoneE164: "+919876500801" },
      });
      expect(rows).toBe(1);
    });

    it("swaps own numbers: PATCH primary↔alternate → 200, version incremented", async () => {
      const c = await createOk(
        "S1",
        person("Swap numbers", "9876500701", { alternatePhones: ["9876500702"] }),
      );
      const r = await W.S1.browser.send("patch", `${BASE}/${c.id}`, {
        expectedVersion: c.version,
        phone: "9876500702",
        alternatePhones: ["9876500701"],
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(customerDetailSchema.parse(r.body)).toMatchObject({
        phoneE164: "+919876500702",
        alternatePhones: ["+919876500701"],
        version: 2,
      });
    });
  });

  it("archived customers still block duplicates, are hidden unless includeArchived=true, cannot be edited (422 customer_archived), can be restored", async () => {
    const c = await createOk("S1", person("Archive me", "9876500601"));

    const archived = await W.S1.browser.post(`${BASE}/${c.id}/archive`, {
      reason: "Created twice by mistake",
    });
    expect(archived.status, JSON.stringify(archived.body)).toBe(200);
    const archivedDetail = customerDetailSchema.parse(archived.body);
    expect(archivedDetail).toMatchObject({ archived: true, version: 2 });
    expect(archivedDetail.allowedActions).not.toContain("edit");
    expect(archivedDetail.allowedActions).not.toContain("archive");
    expect(archivedDetail.allowedActions).toContain("restore");

    const again = await W.S1.browser.post(`${BASE}/${c.id}/archive`, {
      reason: "Archiving a second time",
    });
    expect(again.status).toBe(422);
    expect(again.body).toMatchObject({
      code: "BUSINESS_RULE_VIOLATION",
      fieldErrors: [expect.objectContaining({ code: "already_archived" })],
    });

    // Still reserves its number.
    const dup = await createAs("S1", person("Reuse number", "9876500601"));
    expect(dup.status).toBe(409);

    const hidden = await listPage("S1");
    expect(hidden.items.map((i) => i.id)).not.toContain(c.id);
    const shown = await listPage("S1", "includeArchived=true");
    expect(shown.items.find((i) => i.id === c.id)).toMatchObject({ archived: true });

    const edit = await W.S1.browser.send("patch", `${BASE}/${c.id}`, {
      expectedVersion: 2,
      displayName: "Edited while archived",
    });
    expect(edit.status).toBe(422);
    expect(edit.body).toMatchObject({
      code: "BUSINESS_RULE_VIOLATION",
      fieldErrors: [expect.objectContaining({ code: "customer_archived" })],
    });

    const restored = await W.S1.browser.post(`${BASE}/${c.id}/restore`, {
      reason: "Was a genuine customer",
    });
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect(customerDetailSchema.parse(restored.body)).toMatchObject({
      archived: false,
      version: 3,
    });

    const restoreAgain = await W.S1.browser.post(`${BASE}/${c.id}/restore`, {
      reason: "Restoring a live customer",
    });
    expect(restoreAgain.status).toBe(422);
    expect(restoreAgain.body).toMatchObject({
      fieldErrors: [expect.objectContaining({ code: "not_archived" })],
    });

    const editAfter = await W.S1.browser.send("patch", `${BASE}/${c.id}`, {
      expectedVersion: 3,
      displayName: "Edited after restore",
    });
    expect(editAfter.status).toBe(200);
  });

  it("expectedVersion mismatch → 409 VERSION_CONFLICT with currentRevision", async () => {
    const c = await createOk("S1", person("Versioned", "9876500751"));
    const first = await W.S1.browser.send("patch", `${BASE}/${c.id}`, {
      expectedVersion: 1,
      displayName: "First edit",
    });
    expect(first.status).toBe(200);

    const stale = await W.S1.browser.send("patch", `${BASE}/${c.id}`, {
      expectedVersion: 1,
      displayName: "Stale edit",
    });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: "VERSION_CONFLICT", currentRevision: "2" });
    expect((await detail("OWNER", c.id)).displayName).toBe("First edit");
  });

  describe("scope own/assigned/department/all for list and get", () => {
    let cS1: CustomerDetail;
    let cOwnedByS1: CustomerDetail;
    let cS2: CustomerDetail;
    let cA1: CustomerDetail;
    let cD1: CustomerDetail;
    let cOwner: CustomerDetail;

    beforeAll(async () => {
      cS1 = await createOk("S1", person("Scope created by S1", "9876500101"));
      cOwnedByS1 = await createOk(
        "OWNER",
        person("Scope owned by S1", "9876500102", { ownerEmployeeId: W.S1.employeeId }),
      );
      cS2 = await createOk("S2", person("Scope created by S2", "9876500103"));
      cA1 = await createOk("A1", person("Scope created by A1", "9876500104"));
      cD1 = await createOk("D1", person("Scope created by D1", "9876500105"));
      cOwner = await createOk("OWNER", person("Scope created by owner", "9876500106"));
    }, 60_000);

    it("own sees what they own or created, and nothing else", async () => {
      const page = await expectVisible("S1", {
        organizationId: orgA,
        archivedAt: null,
        OR: [{ ownerId: W.S1.employeeId }, { createdById: W.S1.employeeId }],
      });
      const ids = page.items.map((i) => i.id);
      expect(ids).toEqual(expect.arrayContaining([cS1.id, cOwnedByS1.id]));
      for (const other of [cS2, cA1, cD1, cOwner]) expect(ids).not.toContain(other.id);
      expect((await W.S1.browser.get(`${BASE}/${cOwnedByS1.id}`)).status).toBe(200);
      expect((await W.S1.browser.get(`${BASE}/${cS2.id}`)).status).toBe(404);
    });

    it("assigned sees a customer while an assignment is active, and not before or after", async () => {
      expect((await W.AS.browser.get(`${BASE}/${cA1.id}`)).status).toBe(404);
      const a = await owner.post("/api/v1/assignments", {
        resourceType: "CUSTOMER",
        resourceId: cA1.id,
        employeeId: W.AS.employeeId,
        role: "SECONDARY",
      });
      expect(a.status, JSON.stringify(a.body)).toBe(201);
      const page = await expectVisible("AS", {
        organizationId: orgA,
        archivedAt: null,
        OR: [{ ownerId: W.AS.employeeId }, { createdById: W.AS.employeeId }, { id: cA1.id }],
      });
      expect(page.items.map((i) => i.id)).toEqual([cA1.id]);
      expect((await W.AS.browser.get(`${BASE}/${cA1.id}`)).status).toBe(200);
      expect((await W.AS.browser.get(`${BASE}/${cS2.id}`)).status).toBe(404);
      const end = await owner.post(`/api/v1/assignments/${a.body.id as string}/end`, {
        reason: "Follow-up finished",
      });
      expect(end.status).toBe(200);
      expect((await W.AS.browser.get(`${BASE}/${cA1.id}`)).status).toBe(404);
      expect((await listPage("AS")).total).toBe(0);
    });

    it("department sees the customers of its department, plus its own and created", async () => {
      const page = await expectVisible("D1", {
        organizationId: orgA,
        archivedAt: null,
        OR: [
          { ownerId: W.D1.employeeId },
          { createdById: W.D1.employeeId },
          { departmentId: { in: [W.D1.departmentId] } },
        ],
      });
      const ids = page.items.map((i) => i.id);
      expect(ids).toEqual(expect.arrayContaining([cS1.id, cOwnedByS1.id, cS2.id, cD1.id]));
      expect(ids).not.toContain(cA1.id);
      expect(ids).not.toContain(cOwner.id);
      expect((await W.D1.browser.get(`${BASE}/${cS1.id}`)).status).toBe(200);
      expect((await W.D1.browser.get(`${BASE}/${cA1.id}`)).status).toBe(404);
    });

    it("all sees everything in the organisation", async () => {
      const page = await expectVisible("A1", { organizationId: orgA, archivedAt: null });
      const ids = page.items.map((i) => i.id);
      for (const c of [cS1, cOwnedByS1, cS2, cA1, cD1, cOwner]) expect(ids).toContain(c.id);
      expect((await W.A1.browser.get(`${BASE}/${cS2.id}`)).status).toBe(200);
    });

    it("AC-02: own-scoped S1 GET /customers/{S2's id} → 404 identical to a missing id", async () => {
      const foreign = await W.S1.browser.get(`${BASE}/${cS2.id}`);
      const missing = await W.S1.browser.get(`${BASE}/${randomUUID()}`);
      expect(foreign.status).toBe(404);
      expect(missing.status).toBe(404);
      // correlationId differs per request; everything else must be identical.
      const shape = (b: unknown) => {
        const { status, code, title, detail: d } = b as Record<string, unknown>;
        return { status, code, title, detail: d };
      };
      expect(shape(foreign.body)).toEqual(shape(missing.body));
      expect(Object.keys(foreign.body as object).sort()).toEqual(
        Object.keys(missing.body as object).sort(),
      );
    });

    it("AC-03: own-scoped S1 ?ownerEmployeeId=S2 → items [] total 0", async () => {
      const page = await listPage("S1", `ownerEmployeeId=${W.S2.employeeId}`);
      expect(page.items).toEqual([]);
      expect(page.total).toBe(0);
    });
  });

  it("customers.view without customers.edit → PATCH 403 requiredPermission customers.edit", async () => {
    const c = await createOk("S1", person("Read only for RO", "9876500971"));
    const r = await W.RO.browser.send("patch", `${BASE}/${c.id}`, {
      expectedVersion: 1,
      displayName: "Attempted edit",
    });
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ code: "FORBIDDEN", requiredPermission: "customers.edit" });
    expect((await prisma.customer.findUniqueOrThrow({ where: { id: c.id } })).displayName).toBe(
      "Read only for RO",
    );
  });

  it("view-only caller PATCH/archive/owner on a visible customer → 404 (edit/delete/assign scope)", async () => {
    const c = await createOk("S1", person("Visible, not editable", "7012300901"));

    const seen = await W.VW.browser.get(`${BASE}/${c.id}`);
    expect(seen.status).toBe(200);
    const vw = customerDetailSchema.parse(seen.body);
    for (const action of ["edit", "archive", "transfer_owner"] as const) {
      expect(vw.allowedActions).not.toContain(action);
    }

    const calls = [
      W.VW.browser.send("patch", `${BASE}/${c.id}`, { expectedVersion: 1, displayName: "Nope" }),
      W.VW.browser.post(`${BASE}/${c.id}/archive`, { reason: "Trying to archive" }),
      W.VW.browser.post(`${BASE}/${c.id}/restore`, { reason: "Trying to restore" }),
      W.VW.browser.post(`${BASE}/${c.id}/owner`, {
        employeeId: W.VW.employeeId,
        reason: "Trying to take it",
        expectedVersion: 1,
      }),
    ];
    for (const call of calls) {
      const r = await call;
      expect(r.status).toBe(404);
    }

    const after = await prisma.customer.findUniqueOrThrow({ where: { id: c.id } });
    expect(after).toMatchObject({ version: 1, archivedAt: null, ownerId: W.S1.employeeId });
    expect(after.displayName).toBe("Visible, not editable");
  });

  it("foreign-organisation id → 404 on GET/PATCH/archive/restore/owner, nothing changes", async () => {
    // Control: the same owner can read a customer of their own organisation, so a 404 below is about
    // organisation scope and not about a missing route.
    const control = await createOk("OWNER", person("Control in own org", "9876500970"));
    expect((await owner.get(`${BASE}/${control.id}`)).status).toBe(200);

    const before = await prisma.customer.findUniqueOrThrow({ where: { id: foreignCustomerId } });
    const id = foreignCustomerId;
    const calls = [
      owner.get(`${BASE}/${id}`),
      owner.send("patch", `${BASE}/${id}`, { expectedVersion: 1, displayName: "Taken over" }),
      owner.post(`${BASE}/${id}/archive`, { reason: "Attempted takeover" }),
      owner.post(`${BASE}/${id}/restore`, { reason: "Attempted takeover" }),
      owner.post(`${BASE}/${id}/owner`, {
        employeeId: W.OWNER.employeeId,
        reason: "Attempted takeover",
        expectedVersion: 1,
      }),
    ];
    for (const call of calls) {
      const r = await call;
      expect(r.status).toBe(404);
      expect(r.body).toMatchObject({ code: "NOT_FOUND" });
    }

    const after = await prisma.customer.findUniqueOrThrow({ where: { id } });
    expect(after).toEqual(before);
    expect(await auditFor(id)).toHaveLength(0);
  });

  it("owner transfer: D-050 rules (self-transfer by non-owner 403; new owner without customers.view 400 invalid_owner; department moves; audit CUSTOMER_OWNER_CHANGED)", async () => {
    const c = await createOk("S1", person("Transfer rules", "9876501001"));
    const url = `${BASE}/${c.id}/owner`;

    // A non-owner may not take a customer for themselves.
    const selfTransfer = await W.A1.browser.post(url, {
      employeeId: W.A1.employeeId,
      reason: "Taking it for myself",
      expectedVersion: 1,
    });
    expect(selfTransfer.status).toBe(403);

    // The new owner must hold customers.view.
    const noView = await owner.post(url, {
      employeeId: W.NOVIEW.employeeId,
      reason: "Handing to a non-viewer",
      expectedVersion: 1,
    });
    expect(noView.status).toBe(400);
    expect(noView.body).toMatchObject({ code: "VALIDATION_FAILED" });
    expect(noView.body).toMatchObject({
      fieldErrors: [expect.objectContaining({ path: "employeeId", code: "invalid_owner" })],
    });

    const same = await owner.post(url, {
      employeeId: W.S1.employeeId,
      reason: "Same owner again",
      expectedVersion: 1,
    });
    expect(same.status).toBe(400);
    expect(same.body).toMatchObject({
      fieldErrors: [expect.objectContaining({ path: "employeeId", code: "same_owner" })],
    });

    const moved = await owner.post(url, {
      employeeId: W.A1.employeeId,
      reason: "Hotel desk takes over",
      expectedVersion: 1,
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(customerDetailSchema.parse(moved.body)).toMatchObject({
      owner: { employeeId: W.A1.employeeId },
      departmentId: W.A1.departmentId,
      version: 2,
    });

    // The former owner created it, but S2 (no link to the customer) no longer sees it.
    expect((await W.S2.browser.get(`${BASE}/${c.id}`)).status).toBe(404);

    const row = (await auditFor(c.id)).find((a) => a.action === "CUSTOMER_OWNER_CHANGED");
    expect(row).toMatchObject({
      actorUserId: W.OWNER.userId,
      reason: "Hotel desk takes over",
      before: { ownerId: W.S1.employeeId, departmentId: W.S1.departmentId },
      after: { ownerId: W.A1.employeeId, departmentId: W.A1.departmentId },
    });
  });

  it("create on behalf of another owner: invalid owner → 400 invalid_owner, department rule applies below assign scope all", async () => {
    // Organisation owner: the new owner must hold customers.view.
    const noView = await owner.post(
      BASE,
      person("Owned by a non-viewer", "9876501003", { ownerEmployeeId: W.NOVIEW.employeeId }),
    );
    expect(noView.status).toBe(400);
    expect(noView.body).toMatchObject({
      fieldErrors: [expect.objectContaining({ path: "ownerEmployeeId", code: "invalid_owner" })],
    });

    // D1 holds customers.assign only at department scope: the new owner must be in SALES.
    const outside = await createAs(
      "D1",
      person("Owned by a hotel employee", "9876501201", { ownerEmployeeId: W.A1.employeeId }),
    );
    expect(outside.status).toBe(400);
    expect(outside.body).toMatchObject({
      fieldErrors: [expect.objectContaining({ path: "ownerEmployeeId", code: "invalid_owner" })],
    });

    const inside = await createOk(
      "D1",
      person("Owned by a sales employee", "9876501202", { ownerEmployeeId: W.S2.employeeId }),
    );
    expect(inside).toMatchObject({
      owner: { employeeId: W.S2.employeeId },
      createdBy: { employeeId: W.D1.employeeId },
      departmentId: W.S2.departmentId,
    });
  });

  it("ownerEmployeeId on create without customers.assign → 403", async () => {
    const r = await createAs(
      "S1",
      person("Not mine to give away", "9876501004", { ownerEmployeeId: W.D1.employeeId }),
    );
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ code: "FORBIDDEN", requiredPermission: "customers.assign" });
    const created = await prisma.customerPhone.count({
      where: { organizationId: orgA, phoneE164: "+919876501004" },
    });
    expect(created).toBe(0);
  });

  it("every mutation writes exactly one audit row with actor, entityId, reason where given", async () => {
    const c = await createOk("S1", person("Audit trail", "9876501101"));

    const edit = await W.S1.browser.send("patch", `${BASE}/${c.id}`, {
      expectedVersion: 1,
      displayName: "Audit trail renamed",
    });
    expect(edit.status).toBe(200);
    const archive = await W.S1.browser.post(`${BASE}/${c.id}/archive`, {
      reason: "Customer asked us to pause",
    });
    expect(archive.status).toBe(200);
    const restore = await W.S1.browser.post(`${BASE}/${c.id}/restore`, {
      reason: "Customer is back",
    });
    expect(restore.status).toBe(200);
    const current = await detail("OWNER", c.id);
    const transfer = await owner.post(`${BASE}/${c.id}/owner`, {
      employeeId: W.S2.employeeId,
      reason: "Moving to the second sales desk",
      expectedVersion: current.version,
    });
    expect(transfer.status, JSON.stringify(transfer.body)).toBe(200);

    const rows = await auditFor(c.id);
    expect(rows.map((r) => r.action)).toEqual([
      "CUSTOMER_CREATED",
      "CUSTOMER_UPDATED",
      "CUSTOMER_ARCHIVED",
      "CUSTOMER_RESTORED",
      "CUSTOMER_OWNER_CHANGED",
    ]);
    for (const r of rows) {
      expect(r.entityType).toBe("Customer");
      expect(r.entityId).toBe(c.id);
    }
    expect(rows.find((r) => r.action === "CUSTOMER_CREATED")).toMatchObject({
      actorUserId: W.S1.userId,
      reason: null,
    });
    expect(
      Object.keys(rows.find((r) => r.action === "CUSTOMER_CREATED")?.after as object),
    ).not.toContain("allowedActions");
    // Changed fields only.
    expect(rows.find((r) => r.action === "CUSTOMER_UPDATED")).toMatchObject({
      before: { displayName: "Audit trail" },
      after: { displayName: "Audit trail renamed" },
    });
    expect(rows.find((r) => r.action === "CUSTOMER_ARCHIVED")).toMatchObject({
      actorUserId: W.S1.userId,
      reason: "Customer asked us to pause",
    });
    expect(rows.find((r) => r.action === "CUSTOMER_RESTORED")).toMatchObject({
      actorUserId: W.S1.userId,
      reason: "Customer is back",
    });
    expect(rows.find((r) => r.action === "CUSTOMER_OWNER_CHANGED")).toMatchObject({
      actorUserId: W.OWNER.userId,
      reason: "Moving to the second sales desk",
    });
  });

  it("list q matches name, email and phone digits; filters only narrow", async () => {
    const kavita = await createOk(
      "S1",
      person("Kavita Rao", "9876500501", {
        type: "INDIVIDUAL",
        email: "kavita.rao@travel.test",
        tags: ["vip"],
      }),
    );
    const mehta = await createOk(
      "S1",
      person("Mehta Tours", "9876500502", { type: "CORPORATE", email: "ops@mehta.test" }),
    );

    const ids = async (q: string) =>
      (await listPage("OWNER", `q=${encodeURIComponent(q)}`)).items.map((i) => i.id);
    expect(await ids("kavita")).toEqual([kavita.id]);
    expect(await ids("KAVITA RAO")).toEqual([kavita.id]);
    expect(await ids("kavita.rao@travel")).toEqual([kavita.id]);
    expect(await ids("98765 00502")).toEqual([mehta.id]);
    expect(await ids("+91 98765-00501")).toEqual([kavita.id]);

    const unfiltered = await listPage("OWNER");
    const all = unfiltered.items.map((i) => i.id);
    const filters = [
      "type=CORPORATE",
      "tag=vip",
      `ownerEmployeeId=${W.S1.employeeId}`,
      `departmentId=${W.S1.departmentId}`,
      "lifecycle=PROSPECT",
    ];
    for (const f of filters) {
      const narrowed = await listPage("OWNER", f);
      expect(narrowed.total, f).toBeLessThanOrEqual(unfiltered.total);
      for (const i of narrowed.items) expect(all, f).toContain(i.id);
    }
    expect((await listPage("OWNER", "type=CORPORATE")).items.map((i) => i.id)).toContain(mehta.id);
    expect((await listPage("OWNER", "type=CORPORATE")).items.map((i) => i.id)).not.toContain(
      kavita.id,
    );
    expect((await listPage("OWNER", "tag=vip")).items.map((i) => i.id)).toContain(kavita.id);
    expect((await listPage("OWNER", "tag=vip")).items.map((i) => i.id)).not.toContain(mehta.id);
  });

  it("responses never contain PAN/cost/margin keys", async () => {
    const c = await createOk("S1", person("Shape check", "9876500961"));
    const created = await createAs("S1", person("Shape check two", "9876500962"));
    expect(Object.keys(created.body as object).sort()).toEqual(
      Object.keys(customerDetailSchema.shape).sort(),
    );

    const single = await W.S1.browser.get(`${BASE}/${c.id}`);
    expect(Object.keys(single.body as object).sort()).toEqual(
      Object.keys(customerDetailSchema.shape).sort(),
    );

    const page = await listPage("S1");
    expect(page.items.length).toBeGreaterThan(0);
    const raw = (await W.S1.browser.get(`${BASE}?pageSize=5`)).body as { items: object[] };
    for (const item of raw.items) {
      expect(Object.keys(item).sort()).toEqual(Object.keys(customerSummarySchema.shape).sort());
    }
  });
});

describe("orchestrator review regressions", () => {
  it("a PATCH that changes nothing writes nothing; a stale version is still a conflict", async () => {
    const c = await createOk("S1", person("No-op Customer", "6390000901", { city: "Pune" }));
    const audits = await prisma.auditLog.count({ where: { entityId: c.id } });
    const same = await W.S1.browser.send("patch", `${BASE}/${c.id}`, {
      expectedVersion: c.version,
      city: "Pune",
      phone: "063900 00901",
    });
    expect(same.status, JSON.stringify(same.body)).toBe(200);
    expect(same.body.version).toBe(c.version);
    expect(same.body.updatedAt).toBe(c.updatedAt);
    expect(await prisma.auditLog.count({ where: { entityId: c.id } })).toBe(audits);
    const stale = await W.S1.browser.send("patch", `${BASE}/${c.id}`, {
      expectedVersion: c.version + 1,
      city: "Pune",
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("VERSION_CONFLICT");
  });

  it("an employee with customers.create only can create a customer they then own (D-064)", async () => {
    const r = await createAs("CO", person("Walk-in Guest", "6390000902"));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const row = await prisma.customer.findUniqueOrThrow({ where: { id: r.body.id } });
    expect(row.ownerId).toBe(W.CO.employeeId);
    expect(row.createdById).toBe(W.CO.employeeId);
  });

  it("q matches a complete number typed in any accepted spelling", async () => {
    const c = await createOk("S1", person("Spelling Search", "6390000903"));
    for (const q of ["063900 00903", "+91 63900-00903", "6390000903"]) {
      const page = await listPage("S1", `q=${encodeURIComponent(q)}`);
      expect(
        page.items.map((x) => x.id),
        q,
      ).toContain(c.id);
    }
  });
});
