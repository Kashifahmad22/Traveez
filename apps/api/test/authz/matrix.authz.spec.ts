/**
 * ORC-004 matrix runner (AC-01, AC-19, AC-20 + CSRF and pending-2FA on every route).
 * Every non-public route of the real application is called, with a valid sample request and a real
 * in-organisation record id, as: nobody, a TOTP-pending owner, an employee with no grants, an owner
 * without the CSRF token, an employee whose grants were revoked mid-session, and an employee
 * deactivated mid-session. Each denial is checked for status, problem body and "nothing changed in
 * the database".
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEmployee, login, OWNER_EMAIL, PASSWORD } from "../db/support/fixtures";
import { Browser } from "../db/support/http";
import { isUnsafe, ROUTES, type RouteSpec, routeKey, urlFor, verb } from "./support/route-matrix";
import { ALL_SENSITIVE, allGrants, buildWorld, fingerprint, type World } from "./support/world";

let w: World;

beforeAll(async () => {
  w = await buildWorld();
}, 180_000);
afterAll(async () => {
  await w.close();
});

const nonPublic = ROUTES.filter((r) => r.guard.kind !== "public");
const PROBLEM_KEYS = new Set([
  "type",
  "title",
  "status",
  "code",
  "detail",
  "requiredPermission",
  "correlationId",
  "instance",
]);

function call(b: Browser, r: RouteSpec, opts?: { csrf?: "auto" | "none" | string }) {
  const id = r.idKind ? w.A[r.idKind] : undefined;
  return b.send(verb(r), urlFor(r, w.refsA, id), r.body?.(w.refsA), opts);
}

/** A problem body that carries nothing but the problem itself. */
function expectBareProblem(
  body: Record<string, unknown>,
  status: number,
  code: string,
  ctx: string,
) {
  expect(body.status, ctx).toBe(status);
  expect(body.code, ctx).toBe(code);
  for (const k of Object.keys(body))
    expect(PROBLEM_KEYS.has(k), `${ctx}: unexpected key ${k}`).toBe(true);
}

describe("unauthenticated", () => {
  it("every non-public route answers 401 UNAUTHENTICATED and changes nothing", async () => {
    const before = await fingerprint();
    const anon = new Browser(w.app);
    for (const r of nonPublic) {
      const res = await call(anon, r);
      expect(res.status, routeKey(r)).toBe(401);
      expectBareProblem(res.body, 401, "UNAUTHENTICATED", routeKey(r));
    }
    expect(await fingerprint()).toEqual(before);
  });

  it("a forged session cookie is treated as an expired session on every route", async () => {
    const forged = new Browser(w.app);
    forged.cookies.set("gb_session", "A".repeat(43));
    forged.cookies.set("gb_csrf", "forged");
    for (const r of nonPublic) {
      const res = await call(forged, r);
      expect(res.status, routeKey(r)).toBe(401);
      expectBareProblem(res.body, 401, "SESSION_EXPIRED", routeKey(r));
    }
  });
});

describe("TOTP-pending session (password verified, second factor not yet given)", () => {
  it("is refused everywhere except the TOTP, CSRF and logout endpoints — even for the owner", async () => {
    const pending = new Browser(w.app);
    const r0 = await pending.post("/api/v1/auth/login", { email: OWNER_EMAIL, password: PASSWORD });
    expect(r0.body.status).toBe("TOTP_REQUIRED");
    const before = await fingerprint();
    for (const r of nonPublic.filter((x) => !x.allowPending)) {
      const res = await call(pending, r);
      expect(res.status, routeKey(r)).toBe(401);
      expectBareProblem(res.body, 401, "TOTP_REQUIRED", routeKey(r));
    }
    expect(await fingerprint()).toEqual(before);
    // The routes that do accept it are exactly the reviewed ones (inventory spec pins the list).
    expect((await pending.get("/api/v1/auth/csrf")).status).toBe(200);
  });
});

describe("AC-01: authenticated employee with no grants", () => {
  it("gets 403 naming the missing permission on every module route and changes nothing", async () => {
    const ng = await login(w.app, w.people.NG.email);
    const before = await fingerprint();
    for (const r of nonPublic.filter((x) => x.noGrant === "denied")) {
      const res = await call(ng, r);
      expect(res.status, routeKey(r)).toBe(403);
      expectBareProblem(res.body, 403, "FORBIDDEN", routeKey(r));
      const required =
        r.guard.kind === "permission" ? r.guard.permission : (r.serviceRequires ?? undefined);
      expect(res.body.requiredPermission, routeKey(r)).toBe(required);
    }
    expect(await fingerprint()).toEqual(before);
  });

  it("can still use self-service: /me shows no permissions, CSRF refresh works", async () => {
    const ng = await login(w.app, w.people.NG.email);
    const me = await ng.get("/api/v1/me");
    expect(me.status).toBe(200);
    expect(me.body.permissions).toEqual([]);
    expect(me.body.sensitive).toEqual([]);
    expect(me.body.isOwner).toBe(false);
    expect((await ng.get("/api/v1/auth/csrf")).status).toBe(200);
  });
});

describe("CSRF on every unsafe route", () => {
  it("the owner's own session is refused without, or with a wrong, x-csrf-token; nothing changes", async () => {
    const unsafe = nonPublic.filter(isUnsafe);
    expect(unsafe.length).toBeGreaterThan(25);
    const before = await fingerprint();
    for (const r of unsafe) {
      for (const csrf of ["none", "forged-token"] as const) {
        const res = await call(w.ownerA, r, { csrf });
        expect(res.status, `${routeKey(r)} csrf=${csrf}`).toBe(403);
        // The owner holds every permission, so a bare 403 here can only come from the CSRF check
        // (the API reports it as FORBIDDEN without requiredPermission).
        expectBareProblem(res.body, 403, "FORBIDDEN", routeKey(r));
        expect(res.body.requiredPermission, routeKey(r)).toBeUndefined();
      }
    }
    expect(await fingerprint()).toEqual(before);
    // The session survived (logout without a token did not log out).
    expect((await w.ownerA.get("/api/v1/me")).status).toBe(200);
  });

  it("a CSRF token from another session is refused", async () => {
    const ng = await login(w.app, w.people.NG.email);
    const foreign = ng.cookies.get("gb_csrf") ?? "";
    const r = ROUTES.find((x) => routeKey(x) === "PATCH /employees/:id") as RouteSpec;
    const res = await call(w.ownerA, r, { csrf: foreign });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("FORBIDDEN");
    expect(res.body.requiredPermission).toBeUndefined();
  });
});

describe("AC-19: grants revoked mid-session", () => {
  it("the very next request on every module route is denied; owner routes stay denied", async () => {
    const rev = await createEmployee(w.prisma, w.A.organizationId, {
      email: "revoked@ghar-a.test",
      name: "Revoked Admin",
      departmentCode: "SALES",
      grants: allGrants(),
      sensitive: ALL_SENSITIVE,
    });
    const b = await login(w.app, "revoked@ghar-a.test");
    // Positive control: with the grants, every module GET succeeds.
    for (const r of nonPublic.filter((x) => x.method === "GET" && x.noGrant === "denied")) {
      const res = await call(b, r);
      const expected = r.okStatus ?? (r.guard.kind === "owner" ? 403 : 200);
      expect(res.status, `before revoke ${routeKey(r)}`).toBe(expected);
    }
    // Revoke in the database only: the session stays live, nothing is cached.
    await w.prisma.employeePermission.deleteMany({ where: { employeeId: rev.employeeId } });
    await w.prisma.employeeSensitivePermission.deleteMany({
      where: { employeeId: rev.employeeId },
    });
    const before = await fingerprint();
    for (const r of nonPublic.filter((x) => x.noGrant === "denied")) {
      const res = await call(b, r);
      expect(res.status, routeKey(r)).toBe(403);
      expectBareProblem(res.body, 403, "FORBIDDEN", routeKey(r));
    }
    expect(await fingerprint()).toEqual(before);
    expect((await b.get("/api/v1/me")).body.permissions).toEqual([]);
  });
});

describe("AC-20: deactivated mid-session", () => {
  it("a live cookie is rejected with 401 on every route and its session is revoked", async () => {
    const d = await createEmployee(w.prisma, w.A.organizationId, {
      email: "deact@ghar-a.test",
      name: "Deactivated Admin",
      departmentCode: "SALES",
      grants: allGrants(),
    });
    const b = await login(w.app, "deact@ghar-a.test");
    expect((await b.get("/api/v1/employees")).status).toBe(200);
    // Deactivate behind the API's back: no session revocation, only the user status changes.
    await w.prisma.user.update({ where: { id: d.userId }, data: { status: "DEACTIVATED" } });
    const before = await fingerprint();
    for (const r of nonPublic) {
      const res = await call(b, r);
      expect(res.status, routeKey(r)).toBe(401);
      expectBareProblem(res.body, 401, "SESSION_EXPIRED", routeKey(r));
    }
    expect(await fingerprint()).toEqual(before);
    const live = await w.prisma.session.count({ where: { userId: d.userId, revokedAt: null } });
    expect(live).toBe(0);
  });
});
