/**
 * AUTHENTICATION integration tests: real HTTP → real AuthGuard → real PostgreSQL.
 * Covers ORC-003 required cases 1, 7, 8, 9 plus activation, sessions, throttling.
 */
import type { INestApplication } from "@nestjs/common";
import { notFoundErrorSchema, unauthorizedErrorSchema } from "@ghar/contracts";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { hashToken } from "../../src/security/tokens";
import { totpAt } from "../../src/security/totp";
import { newPrisma, resetDatabase } from "./support/db";
import {
  OWNER_EMAIL,
  PASSWORD,
  activateAndLoginOwner,
  bootApp,
  createEmployee,
  g,
  login,
  seed,
  tokenFrom,
} from "./support/fixtures";
import { Browser } from "./support/http";

let app: INestApplication;
let prisma: PrismaClient;
let orgId: string;
let owner: Browser;
let ownerSecret: string;

beforeAll(async () => {
  await resetDatabase();
  prisma = newPrisma();
  app = await bootApp();
  const s = await seed(prisma);
  orgId = s.organizationId;
  ({ browser: owner, secret: ownerSecret } = await activateAndLoginOwner(app, s));
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("case 1: unauthenticated requests", () => {
  it.each([
    "/api/v1/me",
    "/api/v1/test/hotels",
    "/api/v1/employees/0193a9f2-6c1e-7b3a-9f00-000000000001/access",
  ])("%s → 401 problem", async (url) => {
    const res = await new Browser(app).get(url);
    expect(res.status).toBe(401);
    expect(unauthorizedErrorSchema.safeParse(res.body).success).toBe(true);
  });

  it("a forged session cookie is rejected", async () => {
    const b = new Browser(app);
    b.cookies.set("gb_session", "A".repeat(43));
    const res = await b.get("/api/v1/me");
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("SESSION_EXPIRED");
  });
});

describe("sessions & cookies", () => {
  it("session cookie is httpOnly + SameSite=Lax and only its hash is stored", async () => {
    const b = new Browser(app);
    await createEmployee(prisma, orgId, {
      email: "cookie@ghar.test",
      name: "Cookie",
      departmentCode: "SALES",
    });
    const res = await b.post("/api/v1/auth/login", {
      email: "cookie@ghar.test",
      password: PASSWORD,
    });
    const setCookie = (res.headers["set-cookie"] as unknown as string[]).join("\n");
    expect(setCookie).toMatch(/gb_session=[^;]+;.*HttpOnly/);
    expect(setCookie).toMatch(/gb_session=[^;]+;.*SameSite=Lax/);
    expect(setCookie).not.toMatch(/gb_csrf=[^;]+;.*HttpOnly/); // readable by the SPA by design
    const token = b.cookies.get("gb_session") ?? "";
    expect(await prisma.session.count({ where: { tokenHash: hashToken(token) } })).toBe(1);
    const raw = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
      `select count(*) as n from "Session" where "tokenHash" = $1`,
      token,
    );
    expect(Number(raw[0]?.n)).toBe(0); // the raw token is not in the table
    expect(JSON.stringify(res.body)).not.toContain(token);
  });

  it("logout revokes the session server-side", async () => {
    const b = await login(app, "cookie@ghar.test");
    const old = b.cookies.get("gb_session") ?? "";
    expect((await b.post("/api/v1/auth/logout")).status).toBe(200);
    const replay = new Browser(app);
    replay.cookies.set("gb_session", old);
    expect((await replay.get("/api/v1/me")).status).toBe(401);
  });
});

describe("login", () => {
  it("unknown email and wrong password produce identical 401 bodies (apart from correlationId)", async () => {
    const a = await new Browser(app).post("/api/v1/auth/login", {
      email: "nobody@ghar.test",
      password: "x".repeat(20),
    });
    const b = await new Browser(app).post("/api/v1/auth/login", {
      email: OWNER_EMAIL,
      password: "x".repeat(20),
    });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    const strip = (o: Record<string, unknown>) => ({ ...o, correlationId: undefined });
    expect(strip(a.body)).toEqual(strip(b.body));
  });

  it("throttles after 5 failures for an email (429 + Retry-After) even with the right password", async () => {
    await createEmployee(prisma, orgId, {
      email: "throttle@ghar.test",
      name: "T",
      departmentCode: "SALES",
    });
    for (let i = 0; i < 5; i++) {
      const r = await new Browser(app).post("/api/v1/auth/login", {
        email: "throttle@ghar.test",
        password: "wrong-password-xx",
      });
      expect(r.status).toBe(401);
    }
    const blocked = await new Browser(app).post("/api/v1/auth/login", {
      email: "throttle@ghar.test",
      password: PASSWORD,
    });
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe("RATE_LIMITED");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
  });
});

describe("activation", () => {
  it("rejects invalid tokens and single-use tokens on reuse", async () => {
    const bad = await new Browser(app).post("/api/v1/auth/activate", {
      token: "x".repeat(43),
      password: PASSWORD,
    });
    expect(bad.status).toBe(400);
    expect(bad.body.fieldErrors[0].code).toBe("invalid_activation");

    const sales = await prisma.department.findUniqueOrThrow({
      where: { organizationId_code: { organizationId: orgId, code: "SALES" } },
    });
    const inv = await owner.post("/api/v1/employees/invite", {
      name: "Riya",
      email: "riya@ghar.test",
      primaryDepartmentId: sales.id,
    });
    expect(inv.status).toBe(201);
    const token = tokenFrom(inv.body.activationUrl);
    expect(
      (await new Browser(app).post("/api/v1/auth/activate", { token, password: PASSWORD })).status,
    ).toBe(200);
    const again = await new Browser(app).post("/api/v1/auth/activate", {
      token,
      password: "another good passphrase",
    });
    expect(again.status).toBe(400);
    // Deny by default: the new employee has no grants at all.
    const emp = await prisma.employee.findFirstOrThrow({
      where: { user: { email: "riya@ghar.test" } },
    });
    expect(await prisma.employeePermission.count({ where: { employeeId: emp.id } })).toBe(0);
  });
});

describe("second factor (case 8)", () => {
  it("pending sessions cannot reach protected routes", async () => {
    const b = new Browser(app);
    const r = await b.post("/api/v1/auth/login", { email: OWNER_EMAIL, password: PASSWORD });
    expect(r.body).toEqual({ status: "TOTP_REQUIRED" });
    const me = await b.get("/api/v1/me");
    expect(me.status).toBe(401);
    expect(me.body.code).toBe("TOTP_REQUIRED");
  });

  it("rejects wrong, expired and replayed codes; accepts a fresh one and rotates the session", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const base = Date.now() + 10 * 60_000; // move past the enrolment step
    vi.setSystemTime(base);
    const b = new Browser(app);
    await b.post("/api/v1/auth/login", { email: OWNER_EMAIL, password: PASSWORD });
    const pendingToken = b.cookies.get("gb_session");

    const wrong = await b.post("/api/v1/auth/totp/verify", {
      code: "000000" === totpAt(ownerSecret, base) ? "111111" : "000000",
    });
    expect(wrong.status).toBe(400);
    expect(wrong.body.fieldErrors[0].code).toBe("invalid_totp");

    const expired = totpAt(ownerSecret, base - 120_000); // 4 steps old
    if (![-30_000, 0, 30_000].some((d) => totpAt(ownerSecret, base + d) === expired)) {
      expect((await b.post("/api/v1/auth/totp/verify", { code: expired })).status).toBe(400);
    }

    const code = totpAt(ownerSecret, base);
    const ok = await b.post("/api/v1/auth/totp/verify", { code });
    expect(ok.status).toBe(200);
    expect(b.cookies.get("gb_session")).not.toBe(pendingToken); // rotated
    expect((await b.get("/api/v1/me")).status).toBe(200);

    // Replay: same code, new login in the same time step → rejected.
    const b2 = new Browser(app);
    await b2.post("/api/v1/auth/login", { email: OWNER_EMAIL, password: PASSWORD });
    const replay = await b2.post("/api/v1/auth/totp/verify", { code });
    expect(replay.status).toBe(400);

    // The old pending token is dead after rotation.
    const old = new Browser(app);
    old.cookies.set("gb_session", pendingToken ?? "");
    expect((await old.get("/api/v1/me")).status).toBe(401);
  });
});

describe("CSRF enforced by the real HTTP guard (case 9)", () => {
  it("rejects unsafe requests without, or with a wrong, x-csrf-token", async () => {
    const target = await createEmployee(prisma, orgId, {
      email: "csrf-target@ghar.test",
      name: "C",
      departmentCode: "OPS",
    });
    const access = await owner.get(`/api/v1/employees/${target.employeeId}/access`);
    expect(access.status).toBe(200);
    const body = {
      grants: [g("dashboard", "view", "own")],
      sensitive: [],
      maxDiscountBps: 0,
      expectedPermissionsVersion: access.body.permissionsVersion,
      reason: "Grant dashboard to ops",
    };
    const none = await owner.put(`/api/v1/employees/${target.employeeId}/access`, body, {
      csrf: "none",
    });
    expect(none.status).toBe(403);
    const forged = await owner.put(`/api/v1/employees/${target.employeeId}/access`, body, {
      csrf: "forged.value",
    });
    expect(forged.status).toBe(403);
    // A valid token from ANOTHER session is also rejected (token is bound to the session).
    const other = await login(app, "cookie@ghar.test");
    const foreign = await owner.put(`/api/v1/employees/${target.employeeId}/access`, body, {
      csrf: other.cookies.get("gb_csrf") ?? "",
    });
    expect(foreign.status).toBe(403);
    expect(
      await prisma.employeePermission.count({ where: { employeeId: target.employeeId } }),
    ).toBe(0);

    const ok = await owner.put(`/api/v1/employees/${target.employeeId}/access`, body);
    expect(ok.status).toBe(200);
  });
});

describe("deactivation (case 7)", () => {
  it("revokes existing sessions immediately and blocks new logins", async () => {
    const e = await createEmployee(prisma, orgId, {
      email: "leaver@ghar.test",
      name: "Leaver",
      departmentCode: "SALES",
    });
    const b = await login(app, "leaver@ghar.test");
    expect((await b.get("/api/v1/me")).status).toBe(200);

    const res = await owner.post(`/api/v1/employees/${e.employeeId}/deactivate`, {
      reason: "Left the company",
    });
    expect(res.status).toBe(200);

    const reuse = await b.get("/api/v1/me");
    expect(reuse.status).toBe(401);
    const relogin = await new Browser(app).post("/api/v1/auth/login", {
      email: "leaver@ghar.test",
      password: PASSWORD,
    });
    expect(relogin.status).toBe(401);
    expect(await prisma.session.count({ where: { userId: e.userId, revokedAt: null } })).toBe(0);
    const audit = await prisma.auditLog.findFirst({
      where: { action: "EMPLOYEE_DEACTIVATED", entityId: e.employeeId },
    });
    expect(audit?.reason).toBe("Left the company");
  });

  it("the owner cannot be deactivated", async () => {
    const ownerEmp = await prisma.employee.findFirstOrThrow({
      where: { user: { email: OWNER_EMAIL } },
    });
    const delegated = await createEmployee(prisma, orgId, {
      email: "hr@ghar.test",
      name: "HR",
      departmentCode: "ADMIN",
      grants: [g("employees", "edit", "all")],
    });
    void delegated;
    const res = await owner.post(`/api/v1/employees/${ownerEmp.id}/deactivate`, {
      reason: "Trying to lock out owner",
    });
    expect([403, 404]).toContain(res.status);
    expect((await prisma.user.findUniqueOrThrow({ where: { email: OWNER_EMAIL } })).status).toBe(
      "ACTIVE",
    );
  });
});

describe("malformed ids", () => {
  it("are indistinguishable from unknown ids (404 problem)", async () => {
    const r = await owner.get("/api/v1/employees/not-a-uuid/access");
    expect(r.status).toBe(404);
    expect(notFoundErrorSchema.safeParse(r.body).success).toBe(true);
  });
});
