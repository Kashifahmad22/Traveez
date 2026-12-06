/**
 * BE-006 dashboard summary (GET /api/v1/dashboard/summary, contract D-059) against real PostgreSQL,
 * through real HTTP, the global guard and DB-loaded principals.
 *
 * World (organisation A):
 *   ADMIN dept   owner (ACTIVE)
 *   SALES dept   DEPT viewer, OWN viewer (ACTIVE), SUS (SUSPENDED), DEA (DEACTIVATED),
 *                INVITED I1..I6 with hand-built invitation histories (see below)
 *   HOTELS dept  ALL viewer, DONLY, NODASH (ACTIVE), H1 (INVITED, pending)
 * Organisation B: its own owner and B1 (ACTIVE, dashboard + employees.view all) and B2 (INVITED).
 *
 * Every team figure is checked twice: against hand-computed numbers and against what the same caller
 * can list through GET /employees (EMPLOYEE_ACCESS AC-21: dashboard counts equal listable records).
 */
import { randomBytes } from "node:crypto";
import type { INestApplication } from "@nestjs/common";
import { dashboardSummarySchema, type DashboardSummary } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runSeed } from "../../src/db/seed";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { DATABASE_URL, newPrisma, resetDatabase } from "./support/db";
import { activateAndLoginOwner, bootApp, createEmployee, g, login, seed } from "./support/fixtures";
import type { Browser } from "./support/http";

const DAY = 24 * 60 * 60 * 1000;
const PATH = "/api/v1/dashboard/summary";

let app: INestApplication;
let prisma: PrismaClient;
let orgA: string;
let orgB: string;
let owner: Browser;
const V = {} as Record<"DEPT" | "OWN" | "ALL" | "DONLY" | "NODASH" | "B1", Browser>;
const ID = {} as Record<string, { userId: string; employeeId: string }>;

const dash = g("dashboard", "view", "own");

function person(key: string): { userId: string; employeeId: string } {
  const p = ID[key];
  if (!p) throw new Error(`fixture ${key} was not created`);
  return p;
}

async function setStatus(userId: string, status: "INVITED" | "SUSPENDED" | "DEACTIVATED") {
  await prisma.user.update({
    where: { id: userId },
    data: { status, ...(status === "INVITED" ? { passwordHash: null } : {}) },
  });
}

/** Adds one invitation row. `ageDays` sets createdAt in the past; expiry is relative to now. */
async function invitation(
  organizationId: string,
  userId: string,
  opts: { ageDays: number; expiresInDays: number; used?: boolean; revoked?: boolean },
) {
  const now = Date.now();
  await prisma.userInvitation.create({
    data: {
      organizationId,
      userId,
      tokenHash: randomBytes(32).toString("hex"),
      createdAt: new Date(now - opts.ageDays * DAY),
      expiresAt: new Date(now + opts.expiresInDays * DAY),
      usedAt: opts.used ? new Date(now - DAY) : null,
      revokedAt: opts.revoked ? new Date(now - opts.ageDays * DAY + 1000) : null,
      createdById: userId,
    },
  });
}

async function summary(b: Browser): Promise<DashboardSummary> {
  const r = await b.get(PATH);
  expect(r.status).toBe(200);
  return dashboardSummarySchema.parse(r.body);
}

/** Total the caller can list through GET /employees with the given status filter. */
async function listable(b: Browser, status?: string): Promise<number> {
  const r = await b.get(`/api/v1/employees?pageSize=100${status ? `&status=${status}` : ""}`);
  expect(r.status).toBe(200);
  return (r.body as { total: number }).total;
}

async function expectMatchesListing(b: Browser) {
  const s = await summary(b);
  if (!s.team) throw new Error("team section missing");
  const h = s.team.headcount;
  expect(h.total).toBe(await listable(b));
  expect(h.active).toBe(await listable(b, "ACTIVE"));
  expect(h.invited).toBe(await listable(b, "INVITED"));
  expect(h.suspended).toBe(await listable(b, "SUSPENDED"));
  expect(h.deactivated).toBe(await listable(b, "DEACTIVATED"));
  return s;
}

beforeAll(async () => {
  await resetDatabase();
  prisma = newPrisma();
  app = await bootApp();
  const a = await seed(prisma);
  orgA = a.organizationId;
  ({ browser: owner } = await activateAndLoginOwner(app, a));

  const make = async (
    key: string,
    dept: string,
    grants: ReturnType<typeof g>[] = [],
    org = orgA,
  ) => {
    ID[key] = await createEmployee(prisma, org, {
      email: `${key.toLowerCase()}@${org === orgA ? "a" : "b"}.test`,
      name: `Emp ${key}`,
      departmentCode: dept,
      grants,
    });
    return ID[key];
  };

  await make("DEPT", "SALES", [dash, g("employees", "view", "department")]);
  await make("OWN", "SALES", [dash, g("employees", "view", "own")]);
  await make("ALL", "HOTELS", [dash, g("employees", "view", "all")]);
  await make("DONLY", "HOTELS", [dash]);
  await make("NODASH", "HOTELS", [g("employees", "view", "all")]);
  await make("SUS", "SALES");
  await make("DEA", "SALES");
  await setStatus(person("SUS").userId, "SUSPENDED");
  await setStatus(person("DEA").userId, "DEACTIVATED");

  // Invited employees in SALES, each with a deliberate invitation history:
  //   I1 one live invitation                              -> pending
  //   I2 one expired invitation                           -> expired
  //   I3 reissued: old one revoked, new one live          -> pending (counted once)
  //   I4 reissued: old one revoked, new one expired       -> expired
  //   I5 older invitation still live, NEWER one expired   -> expired (latest decides, not "any live")
  //   I6 latest invitation revoked, nothing live          -> neither
  for (const k of ["I1", "I2", "I3", "I4", "I5", "I6"]) {
    await make(k, "SALES");
    await setStatus(person(k).userId, "INVITED");
  }
  await invitation(orgA, person("I1").userId, { ageDays: 1, expiresInDays: 6 });
  await invitation(orgA, person("I2").userId, { ageDays: 10, expiresInDays: -3 });
  await invitation(orgA, person("I3").userId, { ageDays: 10, expiresInDays: -3, revoked: true });
  await invitation(orgA, person("I3").userId, { ageDays: 1, expiresInDays: 6 });
  await invitation(orgA, person("I4").userId, { ageDays: 20, expiresInDays: -13, revoked: true });
  await invitation(orgA, person("I4").userId, { ageDays: 10, expiresInDays: -3 });
  await invitation(orgA, person("I5").userId, { ageDays: 5, expiresInDays: 2 });
  await invitation(orgA, person("I5").userId, { ageDays: 2, expiresInDays: -1 });
  await invitation(orgA, person("I6").userId, { ageDays: 1, expiresInDays: 6, revoked: true });

  await make("H1", "HOTELS");
  await setStatus(person("H1").userId, "INVITED");
  await invitation(orgA, person("H1").userId, { ageDays: 1, expiresInDays: 6 });

  // Organisation B: never visible from A, and A never visible from B.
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
  await make("B1", "SALES", [dash, g("employees", "view", "all")], orgB);
  await make("B2", "SALES", [], orgB);
  await setStatus(person("B2").userId, "INVITED");
  await invitation(orgB, person("B2").userId, { ageDays: 1, expiresInDays: 6 });

  for (const k of ["DEPT", "OWN", "ALL", "DONLY", "NODASH"] as const) {
    V[k] = await login(app, `${k.toLowerCase()}@a.test`);
  }
  V.B1 = await login(app, "b1@b.test");
}, 120_000);

afterAll(async () => {
  await app?.close();
  await prisma?.$disconnect();
});

describe("dashboard summary: access", () => {
  it("6. without dashboard.view the API answers 403, even with employees.view at scope all", async () => {
    const r = await V.NODASH.get(PATH);
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ code: "FORBIDDEN", requiredPermission: "dashboard.view" });
  });

  it("2. dashboard-only employee: exactly { generatedAt }, no fabricated sections", async () => {
    const r = await V.DONLY.get(PATH);
    expect(r.status).toBe(200);
    expect(Object.keys(r.body as object)).toEqual(["generatedAt"]);
    expect(dashboardSummarySchema.parse(r.body).generatedAt).toMatch(/Z$/);
  });
});

describe("dashboard summary: team figures", () => {
  it("1. owner: organisation-wide figures, status breakdown and invitation states", async () => {
    const s = await expectMatchesListing(owner);
    expect(s.team?.scope).toBe("all");
    // owner, DEPT, OWN, ALL, DONLY, NODASH = 6 active; I1..I6 + H1 = 7 invited; 1 suspended; 1 deactivated
    expect(s.team?.headcount).toEqual({
      total: 15,
      active: 6,
      invited: 7,
      suspended: 1,
      deactivated: 1,
    });
    // pending: I1, I3, H1 · expired: I2, I4, I5 · I6 (revoked) neither
    expect(s.team?.invitations).toEqual({ pending: 3, expired: 3 });
  });

  it("5. all-scoped viewer sees the same organisation-wide figures, but no audit activity", async () => {
    const s = await expectMatchesListing(V.ALL);
    expect(s.team?.scope).toBe("all");
    expect(s.team?.headcount.total).toBe(15);
    expect(s.team?.invitations).toEqual({ pending: 3, expired: 3 });
    expect(s).not.toHaveProperty("recentActivity");
  });

  it("4. department-scoped viewer counts only themselves and employees whose primary department is theirs", async () => {
    const s = await expectMatchesListing(V.DEPT);
    expect(s.team?.scope).toBe("department");
    // SALES: DEPT, OWN active; SUS; DEA; I1..I6
    expect(s.team?.headcount).toEqual({
      total: 10,
      active: 2,
      invited: 6,
      suspended: 1,
      deactivated: 1,
    });
    // H1 (HOTELS, pending) is out of scope and not counted.
    expect(s.team?.invitations).toEqual({ pending: 2, expired: 3 });
    expect(s).not.toHaveProperty("recentActivity");
  });

  it("3. own-scoped viewer counts only themselves", async () => {
    const s = await expectMatchesListing(V.OWN);
    expect(s.team).toEqual({
      scope: "own",
      headcount: { total: 1, active: 1, invited: 0, suspended: 0, deactivated: 0 },
      invitations: { pending: 0, expired: 0 },
    });
  });

  it("8a. a newly seeded second organisation: figures cover only its own three employees", async () => {
    // Organisation B holds only its owner (INVITED, not activated), B1 and B2. Not an empty scope.
    const s = await expectMatchesListing(V.B1);
    expect(s.team?.headcount).toEqual({
      total: 3,
      active: 1,
      invited: 2,
      suspended: 0,
      deactivated: 0,
    });
    expect(s).not.toHaveProperty("recentActivity");
  });

  it("9. invitation counts follow the latest invitation, matching the activation card for every invited employee", async () => {
    const want: Record<string, "PENDING" | "EXPIRED" | "REVOKED"> = {
      I1: "PENDING",
      I2: "EXPIRED",
      I3: "PENDING",
      I4: "EXPIRED",
      I5: "EXPIRED",
      I6: "REVOKED",
      H1: "PENDING",
    };
    for (const [k, state] of Object.entries(want)) {
      const r = await owner.get(`/api/v1/employees/${person(k).employeeId}/activation`);
      expect(r.status).toBe(200);
      expect((r.body as { latestInvitation: { state: string } }).latestInvitation.state).toBe(
        state,
      );
    }
    const s = await summary(owner);
    const pending = Object.values(want).filter((x) => x === "PENDING").length;
    const expired = Object.values(want).filter((x) => x === "EXPIRED").length;
    expect(s.team?.invitations).toEqual({ pending, expired });
    expect(pending + expired).toBeLessThanOrEqual(s.team?.headcount.invited ?? 0);
  });

  it("7. organisations never see each other's employees", async () => {
    const a = await summary(owner);
    const b = await summary(V.B1);
    expect(a.team?.headcount.total).toBe(15);
    expect(b.team?.headcount.total).toBe(3);
    // B's seeded owner (not activated) and B2; none of A's seven invitations.
    expect(b.team?.invitations).toEqual({ pending: 2, expired: 0 });
    const countA = await prisma.employee.count({ where: { organizationId: orgA } });
    const countB = await prisma.employee.count({ where: { organizationId: orgB } });
    expect([countA, countB]).toEqual([15, 3]);
  });

  it("8b. smallest possible scope: a department with no other members counts only the caller", async () => {
    // A truly empty scope cannot occur: employeeScopeWhere() always includes the caller's own record
    // (own, department and all scopes alike). The minimum is the caller alone, with zeros elsewhere.
    ID.SOLO = await createEmployee(prisma, orgA, {
      email: "solo@a.test",
      name: "Emp SOLO",
      departmentCode: "TRANSPORT",
      grants: [dash, g("employees", "view", "department")],
    });
    const solo = await login(app, "solo@a.test");
    const s = await expectMatchesListing(solo);
    expect(s.team).toEqual({
      scope: "department",
      headcount: { total: 1, active: 1, invited: 0, suspended: 0, deactivated: 0 },
      invitations: { pending: 0, expired: 0 },
    });
    expect(s).not.toHaveProperty("recentActivity");
  });
});

describe("dashboard summary: recent activity (owner only)", () => {
  it("10. newest 10 events, newest first, matching the audit log, without excluded fields", async () => {
    // Twelve events stamped in the future so they are certainly the newest rows.
    const base = Date.now() + 365 * DAY;
    for (let i = 0; i < 12; i += 1) {
      await prisma.auditLog.create({
        data: {
          organizationId: orgA,
          actorUserId: person("DEPT").userId,
          action: "EMPLOYEE_PROFILE_UPDATED",
          entityType: "Employee",
          entityId: person("I1").employeeId,
          before: { secret: "before-payload" },
          after: { secret: "after-payload" },
          reason: `reason-text-${i}`,
          requestId: `request-${i}`,
          at: new Date(base + i * 1000),
        },
      });
    }
    // One newer event in organisation B must never appear for A.
    await prisma.auditLog.create({
      data: {
        organizationId: orgB,
        action: "EMPLOYEE_INVITED",
        entityType: "Employee",
        entityId: person("B2").employeeId,
        at: new Date(base + 60_000),
      },
    });

    const r = await owner.get(PATH);
    expect(r.status).toBe(200);
    const s = dashboardSummarySchema.parse(r.body);
    const items = s.recentActivity?.items ?? [];
    expect(items).toHaveLength(10);
    const times = items.map((e) => Date.parse(e.at));
    expect(times).toEqual([...times].sort((x, y) => y - x));
    expect(times[0]).toBe(base + 11_000);
    expect(items[0]).toMatchObject({
      action: "EMPLOYEE_PROFILE_UPDATED",
      category: "lifecycle",
      module: "employees",
      actorName: "Emp DEPT",
      entityType: "Employee",
      entityId: person("I1").employeeId,
    });

    // Same events, same order as the owner's audit log.
    const audit = await owner.get("/api/v1/audit-logs?limit=10");
    expect(items.map((e) => e.id)).toEqual(
      (audit.body as { items: { id: string }[] }).items.map((e) => e.id),
    );

    // Excluded fields are absent from the raw JSON, and their values never leak.
    const raw = JSON.stringify(r.body);
    for (const leaked of ["before-payload", "after-payload", "reason-text", "request-"]) {
      expect(raw).not.toContain(leaked);
    }
    for (const item of (r.body as { recentActivity: { items: object[] } }).recentActivity.items) {
      expect(Object.keys(item).sort()).toEqual(
        ["action", "actorName", "at", "category", "entityId", "entityType", "id", "module"].sort(),
      );
    }
  });

  it("10b. non-owners never receive recentActivity, whatever else they hold", async () => {
    for (const b of [V.ALL, V.DEPT, V.OWN, V.DONLY, V.B1]) {
      const r = await b.get(PATH);
      expect(r.status).toBe(200);
      expect(r.body).not.toHaveProperty("recentActivity");
      expect(JSON.stringify(r.body)).not.toContain("EMPLOYEE_PROFILE_UPDATED");
    }
  });
});

describe("dashboard summary: permission changes", () => {
  it("11. granting and revoking takes effect on the next request", async () => {
    const before = await summary(V.DONLY);
    expect(before).not.toHaveProperty("team");

    // Owner grants employees.view (department) through the real access API.
    const access = await owner.get(`/api/v1/employees/${person("DONLY").employeeId}/access`);
    const version = (access.body as { permissionsVersion: number }).permissionsVersion;
    const grant = await owner.put(`/api/v1/employees/${person("DONLY").employeeId}/access`, {
      grants: [dash, g("employees", "view", "department")],
      sensitive: [],
      maxDiscountBps: 0,
      expectedPermissionsVersion: version,
      reason: "BE-006 permission change test",
    });
    expect(grant.status).toBe(200);

    const granted = await expectMatchesListing(V.DONLY);
    expect(granted.team?.scope).toBe("department");
    // HOTELS: ALL, DONLY, NODASH active; H1 invited (pending)
    expect(granted.team?.headcount).toEqual({
      total: 4,
      active: 3,
      invited: 1,
      suspended: 0,
      deactivated: 0,
    });

    // Revoke dashboard.view: the next request is refused.
    const revoke = await owner.put(`/api/v1/employees/${person("DONLY").employeeId}/access`, {
      grants: [g("employees", "view", "department")],
      sensitive: [],
      maxDiscountBps: 0,
      expectedPermissionsVersion: version + 1,
      reason: "BE-006 permission change test",
    });
    expect(revoke.status).toBe(200);
    expect((await V.DONLY.get(PATH)).status).toBe(403);
  });
});
