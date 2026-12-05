/**
 * AUTHORIZATION integration tests: real HTTP → real AuthGuard → principal loaded from PostgreSQL.
 * Covers ORC-003 required cases 2, 3, 4, 5, 6, 10 plus revocation, delegation and escalation.
 * Cases 3–5 use the test-only harness routes (support/harness.module.ts) because hotel, transport
 * and quotation endpoints arrive in Phases 3–4; the guard, principal and access core are the real ones.
 */
import type { INestApplication } from "@nestjs/common";
import { forbiddenErrorSchema, notFoundErrorSchema } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { newPrisma, resetDatabase } from "./support/db";
import {
  PASSWORD,
  activateAndLoginOwner,
  bootApp,
  createEmployee,
  g,
  login,
  seed,
} from "./support/fixtures";
import { HARNESS_SUPPLIERS } from "./support/harness.module";
import { Browser } from "./support/http";

let app: INestApplication;
let prisma: PrismaClient;
let orgId: string;
let owner: Browser;
const E = {} as Record<
  "N" | "S1" | "S2" | "H1" | "T1" | "D",
  { userId: string; employeeId: string }
>;
const B = {} as Record<"N" | "S1" | "S2" | "H1" | "T1" | "D", Browser>;

beforeAll(async () => {
  await resetDatabase();
  prisma = newPrisma();
  app = await bootApp();
  const s = await seed(prisma);
  orgId = s.organizationId;
  ({ browser: owner } = await activateAndLoginOwner(app, s));

  E.N = await createEmployee(prisma, orgId, {
    email: "n@ghar.test",
    name: "New",
    departmentCode: "SALES",
  });
  E.S1 = await createEmployee(prisma, orgId, {
    email: "s1@ghar.test",
    name: "Sales One",
    departmentCode: "SALES",
    grants: [g("quotations", "view", "assigned"), g("employees", "view", "own")],
  });
  E.S2 = await createEmployee(prisma, orgId, {
    email: "s2@ghar.test",
    name: "Sales Two",
    departmentCode: "SALES",
    grants: [g("quotations", "view", "assigned"), g("employees", "view", "own")],
  });
  E.H1 = await createEmployee(prisma, orgId, {
    email: "h1@ghar.test",
    name: "Hotel Mgr",
    departmentCode: "HOTELS",
    grants: [
      g("hotels", "view", "assigned"),
      g("hotels", "edit", "assigned"),
      g("quotations", "view", "assigned"),
    ],
  });
  E.T1 = await createEmployee(prisma, orgId, {
    email: "t1@ghar.test",
    name: "Transport Mgr",
    departmentCode: "TRANSPORT",
    grants: [g("transport", "view", "assigned"), g("suppliers", "view", "all")],
  });
  // Delegated admin: may edit employees in its department, holds only hotels.view.
  E.D = await createEmployee(prisma, orgId, {
    email: "d@ghar.test",
    name: "Delegated",
    departmentCode: "SALES",
    grants: [
      g("employees", "view", "department"),
      g("employees", "edit", "department"),
      g("hotels", "view", "department"),
    ],
  });
  // Sensitive keys need a second factor at login, so H1/T1 get theirs AFTER logging in
  // (the escalation test below separately proves that such a change forces re-login).
  for (const k of ["N", "S1", "S2", "H1", "T1", "D"] as const)
    B[k] = await login(app, `${k.toLowerCase()}@ghar.test`);
  await prisma.employeeSensitivePermission.create({
    data: { organizationId: orgId, employeeId: E.H1.employeeId, permission: "hotel_rates" },
  });
  await prisma.employeeSensitivePermission.create({
    data: { organizationId: orgId, employeeId: E.T1.employeeId, permission: "transport_costs" },
  });
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

describe("case 2: no module access without a grant", () => {
  it("a new employee is authenticated but denied every module route", async () => {
    expect((await B.N.get("/api/v1/me")).status).toBe(200);
    for (const [url, perm] of [
      ["/api/v1/test/hotels", "hotels.view"],
      ["/api/v1/test/transport", "transport.view"],
      ["/api/v1/test/quotation-line", "quotations.view"],
      [`/api/v1/employees/${E.S1.employeeId}/access`, "employees.view"],
    ] as const) {
      const r = await B.N.get(url);
      expect(r.status, url).toBe(403);
      expect(forbiddenErrorSchema.parse(r.body).requiredPermission).toBe(perm);
    }
    expect((await B.N.get("/api/v1/test/suppliers")).status).toBe(403);
  });

  it("/me reflects exactly the granted permissions", async () => {
    const me = await B.S1.get("/api/v1/me");
    expect(me.body.permissions).toEqual(
      expect.arrayContaining([
        { key: "quotations.view", scope: "assigned" },
        { key: "employees.view", scope: "own" },
      ]),
    );
    expect(me.body.permissions).toHaveLength(2);
    expect(me.body.sensitive).toEqual([]);
    expect(me.body.isOwner).toBe(false);
  });
});

describe("cases 3 & 4: hotel / transport isolation", () => {
  const pick = (category: string) => {
    const found = HARNESS_SUPPLIERS.find((s) => s.category === category);
    if (!found) throw new Error(`missing ${category} fixture`);
    return found;
  };
  const hotel = pick("HOTEL");
  const cab = pick("TRANSPORT");

  it("transport manager cannot reach hotel routes or hotel supplier records", async () => {
    expect((await B.T1.get("/api/v1/test/hotels")).status).toBe(403);
    const list = await B.T1.get("/api/v1/test/suppliers");
    expect(list.status).toBe(200);
    const cats = (list.body.items as { category: string }[]).map((i) => i.category);
    expect(cats).toContain("TRANSPORT");
    expect(cats).not.toContain("HOTEL");
    const direct = await B.T1.get(`/api/v1/test/suppliers/${hotel.id}`);
    expect(direct.status).toBe(404);
    expect(notFoundErrorSchema.safeParse(direct.body).success).toBe(true);
    expect((await B.T1.get(`/api/v1/test/suppliers/${cab.id}`)).status).toBe(200);
  });

  it("hotel manager cannot reach transport routes or transport vendor records", async () => {
    expect((await B.H1.get("/api/v1/test/transport")).status).toBe(403);
    const list = await B.H1.get("/api/v1/test/suppliers");
    expect((list.body.items as { category: string }[]).map((i) => i.category)).toEqual(["HOTEL"]);
    expect((await B.H1.get(`/api/v1/test/suppliers/${cab.id}`)).status).toBe(404);
  });
});

describe("case 5: sales cannot retrieve supplier costs", () => {
  it("cost and margin keys are absent from the sales response (not null)", async () => {
    const r = await B.S1.get("/api/v1/test/quotation-line");
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body)).not.toMatch(/cost|margin/i);
    for (const line of r.body.lines)
      expect(Object.keys(line).sort()).toEqual(["description", "sellExTaxPaise"]);
  });

  it("hotel_rates alone reveals hotel cost only; never transport cost or margin", async () => {
    const r = await B.H1.get("/api/v1/test/quotation-line");
    const [hotelLine, cabLine] = r.body.lines;
    expect(hotelLine.costPaise).toBe("3500000");
    expect("marginPaise" in hotelLine).toBe(false);
    expect("costPaise" in cabLine).toBe(false);
  });

  it("the owner sees everything", async () => {
    const r = await owner.get("/api/v1/test/quotation-line");
    expect(r.body.lines[0]).toHaveProperty("marginPaise", "700000");
    expect(r.body.lines[1]).toHaveProperty("costPaise", "1200000");
  });
});

describe("case 6: unauthorised record ids return the consistent 404", () => {
  it("out-of-scope, non-existent and malformed ids are indistinguishable", async () => {
    const own = await B.S1.get(`/api/v1/employees/${E.S1.employeeId}/access`);
    expect(own.status).toBe(200);
    const responses = [
      await B.S1.get(`/api/v1/employees/${E.S2.employeeId}/access`), // exists, out of scope
      await B.S1.get("/api/v1/employees/0193a9f2-6c1e-7b3a-9f00-0000000fffff/access"), // does not exist
      await B.S1.get("/api/v1/employees/12345/access"), // malformed
    ];
    const strip = (b: Record<string, unknown>) => ({ ...b, correlationId: undefined });
    for (const r of responses) {
      expect(r.status).toBe(404);
      expect(notFoundErrorSchema.safeParse(r.body).success).toBe(true);
    }
    const [outOfScope, missing, malformed] = responses.map(
      (r) => r.body as Record<string, unknown>,
    );
    expect(strip(outOfScope ?? {})).toEqual(strip(missing ?? {}));
    expect(strip(missing ?? {})).toEqual(strip(malformed ?? {}));
    expect(JSON.stringify(outOfScope)).not.toContain(E.S2.employeeId);
  });

  it("query parameters cannot widen scope", async () => {
    const r = await B.S1.get(
      `/api/v1/employees/${E.S2.employeeId}/access?scope=all&ownerId=${E.S2.employeeId}`,
    );
    expect(r.status).toBe(404);
  });
});

describe("case 10: permission changes generate audit records", () => {
  it("one PERMISSIONS_CHANGED row with before, after, diff, reason and actor", async () => {
    const before = await prisma.auditLog.count({ where: { action: "PERMISSIONS_CHANGED" } });
    const cur = await owner.get(`/api/v1/employees/${E.N.employeeId}/access`);
    const r = await owner.put(`/api/v1/employees/${E.N.employeeId}/access`, {
      grants: [g("dashboard", "view", "own"), g("followups", "view", "own")],
      sensitive: [],
      maxDiscountBps: 0,
      expectedPermissionsVersion: cur.body.permissionsVersion,
      reason: "Onboarding: basic access",
    });
    expect(r.status).toBe(200);
    expect(r.body.permissionsVersion).toBe(cur.body.permissionsVersion + 1);
    expect(await prisma.auditLog.count({ where: { action: "PERMISSIONS_CHANGED" } })).toBe(
      before + 1,
    );
    const row = await prisma.auditLog.findFirstOrThrow({
      where: { action: "PERMISSIONS_CHANGED", entityId: E.N.employeeId },
      orderBy: { at: "desc" },
    });
    expect(row.reason).toBe("Onboarding: basic access");
    expect(row.before).toMatchObject({ grants: [] });
    expect((row.after as { change: { added: unknown[] } }).change.added).toHaveLength(2);
    const ownerUser = await prisma.user.findFirstOrThrow({
      where: { ownedOrganization: { isNot: null } },
    });
    expect(row.actorUserId).toBe(ownerUser.id);
  });

  it("stale expectedPermissionsVersion → 409 and nothing changes", async () => {
    const r = await owner.put(`/api/v1/employees/${E.N.employeeId}/access`, {
      grants: [],
      sensitive: [],
      maxDiscountBps: 0,
      expectedPermissionsVersion: 0,
      reason: "Stale editor tab",
    });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("VERSION_CONFLICT");
    expect(await prisma.employeePermission.count({ where: { employeeId: E.N.employeeId } })).toBe(
      2,
    );
  });
});

describe("revocation and escalation take effect on the next request", () => {
  it("revoking a grant blocks the very next request of a live session", async () => {
    expect((await B.N.get("/api/v1/me")).body.permissions).toHaveLength(2);
    const cur = await owner.get(`/api/v1/employees/${E.S1.employeeId}/access`);
    expect((await B.S1.get("/api/v1/test/quotation-line")).status).toBe(200);
    await owner.put(`/api/v1/employees/${E.S1.employeeId}/access`, {
      grants: [g("employees", "view", "own")],
      sensitive: [],
      maxDiscountBps: 0,
      expectedPermissionsVersion: cur.body.permissionsVersion,
      reason: "Remove quotations access",
    });
    expect((await B.S1.get("/api/v1/test/quotation-line")).status).toBe(403);
  });

  it("granting a sensitive key revokes the target's sessions (second factor now required)", async () => {
    const cur = await owner.get(`/api/v1/employees/${E.S2.employeeId}/access`);
    await owner.put(`/api/v1/employees/${E.S2.employeeId}/access`, {
      grants: cur.body.grants,
      sensitive: ["sensitive.margins"],
      maxDiscountBps: 0,
      expectedPermissionsVersion: cur.body.permissionsVersion,
      reason: "Promoted to sales lead",
    });
    expect((await B.S2.get("/api/v1/me")).status).toBe(401);
    const relog = await new Browser(app).post("/api/v1/auth/login", {
      email: "s2@ghar.test",
      password: PASSWORD,
    });
    expect(relog.body).toEqual({ status: "TOTP_ENROLLMENT_REQUIRED" });
  });
});

describe("delegation guard", () => {
  it("a delegated admin cannot grant beyond their own authority, edit themselves, or touch the owner", async () => {
    const target = await createEmployee(prisma, orgId, {
      email: "target@ghar.test",
      name: "Target",
      departmentCode: "SALES",
    });
    const cur = await B.D.get(`/api/v1/employees/${target.employeeId}/access`);
    expect(cur.status).toBe(200);
    const auditBefore = await prisma.auditLog.count({ where: { action: "PERMISSIONS_CHANGED" } });

    const tooWide = await B.D.put(`/api/v1/employees/${target.employeeId}/access`, {
      grants: [g("hotels", "view", "all")],
      sensitive: [],
      maxDiscountBps: 0,
      expectedPermissionsVersion: cur.body.permissionsVersion,
      reason: "Attempted over-grant",
    });
    expect(tooWide.status).toBe(403);
    const notHeld = await B.D.put(`/api/v1/employees/${target.employeeId}/access`, {
      grants: [],
      sensitive: ["sensitive.profit"],
      maxDiscountBps: 0,
      expectedPermissionsVersion: cur.body.permissionsVersion,
      reason: "Attempted sensitive grant",
    });
    expect(notHeld.status).toBe(403);
    const self = await B.D.put(`/api/v1/employees/${E.D.employeeId}/access`, {
      grants: [g("finance", "view", "all")],
      sensitive: [],
      maxDiscountBps: 0,
      expectedPermissionsVersion: 0,
      reason: "Self escalation",
    });
    expect(self.status).toBe(403);
    const ownerEmp = await prisma.employee.findFirstOrThrow({
      where: { user: { ownedOrganization: { isNot: null } } },
    });
    expect((await B.D.get(`/api/v1/employees/${ownerEmp.id}/access`)).status).toBe(404); // outside dept scope

    const ok = await B.D.put(`/api/v1/employees/${target.employeeId}/access`, {
      grants: [g("hotels", "view", "assigned")],
      sensitive: [],
      maxDiscountBps: 0,
      expectedPermissionsVersion: cur.body.permissionsVersion,
      reason: "Within own authority",
    });
    expect(ok.status).toBe(200);
    expect(await prisma.auditLog.count({ where: { action: "PERMISSIONS_CHANGED" } })).toBe(
      auditBefore + 1,
    );
  });
});
