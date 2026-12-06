/**
 * ORC-004: owner-only routes and owner protection against a FULLY privileged non-owner
 * (every permission key at scope "all", every sensitive key, TOTP enrolled).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { login } from "../db/support/fixtures";
import type { Browser } from "../db/support/http";
import { ROUTES, type RouteSpec, routeKey, urlFor, verb } from "./support/route-matrix";
import { buildWorld, fingerprint, type World } from "./support/world";

let w: World;
let SUPER: Browser;

beforeAll(async () => {
  w = await buildWorld();
  SUPER = await login(w.app, w.people.SUPER.email);
}, 180_000);
afterAll(async () => {
  await w.close();
});

const ownerRoutes = ROUTES.filter((r) => r.guard.kind === "owner");
const reason = "ORC-004 owner-only";

function call(b: Browser, r: RouteSpec) {
  const id = r.idKind ? w.A[r.idKind] : undefined;
  return b.send(verb(r), urlFor(r, w.refsA, id), r.body?.(w.refsA));
}

describe("owner-only routes", () => {
  it("the fully privileged non-owner holds every permission (positive control)", async () => {
    const me = await SUPER.get("/api/v1/me");
    expect(me.body.isOwner).toBe(false);
    expect(me.body.permissions).toHaveLength(86);
    expect(me.body.permissions.every((p: { scope: string }) => p.scope === "all")).toBe(true);
    expect(me.body.sensitive).toHaveLength(8);
  });

  it("are refused to the fully privileged non-owner with a bare 403, and nothing changes", async () => {
    expect(ownerRoutes.map(routeKey).sort()).toEqual([
      "GET /access-review/employees/:id",
      "GET /audit-logs",
      "GET /audit-logs/:id",
      "POST /access-review/employees/:id/reviewed",
      "POST /permission-templates",
      "POST /tax-rules/:id/approve",
      "POST /tax-rules/:id/retire",
      "PUT /permission-templates/:id",
    ]);
    const before = await fingerprint();
    for (const r of ownerRoutes) {
      const res = await call(SUPER, r);
      expect(res.status, routeKey(r)).toBe(403);
      expect(res.body.code, routeKey(r)).toBe("FORBIDDEN");
      // No permission would help: the problem must not suggest one.
      expect(res.body.requiredPermission, routeKey(r)).toBeUndefined();
      for (const k of Object.keys(res.body))
        expect(
          ["type", "title", "status", "code", "detail", "correlationId"],
          routeKey(r),
        ).toContain(k);
    }
    expect(await fingerprint()).toEqual(before);
  });

  it("are reachable by the owner with the same requests (the 403 is about ownership, not input)", async () => {
    for (const r of ownerRoutes) {
      const res = await call(w.ownerA, r);
      expect(res.status, routeKey(r)).toBeLessThan(300);
    }
  });
});

describe("the owner is untouchable, and nobody edits their own access", () => {
  it("the privileged non-owner cannot change, deactivate or re-department the owner", async () => {
    const owner = w.A.owner.employeeId;
    const before = await fingerprint();
    const ownerAccess = await w.ownerA.get(`/api/v1/employees/${owner}/access`);
    const attempts = [
      SUPER.put(`/api/v1/employees/${owner}/access`, {
        grants: [],
        sensitive: [],
        maxDiscountBps: 0,
        expectedPermissionsVersion: ownerAccess.body.permissionsVersion,
        reason,
      }),
      SUPER.post(`/api/v1/employees/${owner}/access/apply-template`, {
        templateId: w.A.template,
        mode: "replace",
        expectedPermissionsVersion: ownerAccess.body.permissionsVersion,
        reason,
      }),
      SUPER.post(`/api/v1/employees/${owner}/deactivate`, { reason }),
      SUPER.put(`/api/v1/employees/${owner}/departments`, {
        primaryDepartmentId: w.A.department,
        additionalDepartmentIds: [],
        reason,
      }),
    ];
    for (const res of await Promise.all(attempts)) {
      expect([400, 403]).toContain(res.status);
      expect(res.status, JSON.stringify(res.body)).not.toBe(200);
    }
    expect(await fingerprint()).toEqual(before);
  });

  it("the privileged non-owner cannot widen their own access through any access route", async () => {
    const me = w.people.SUPER.employeeId;
    const cur = await SUPER.get(`/api/v1/employees/${me}/access`);
    const v = cur.body.permissionsVersion as number;
    const before = await fingerprint();
    const results = [
      await SUPER.put(`/api/v1/employees/${me}/access`, {
        grants: cur.body.grants,
        sensitive: cur.body.sensitive,
        maxDiscountBps: 10_000,
        expectedPermissionsVersion: v,
        reason,
      }),
      await SUPER.post(`/api/v1/employees/${me}/access/copy-from`, {
        sourceEmployeeId: w.A.employee,
        expectedPermissionsVersion: v,
        reason,
      }),
      await SUPER.post(`/api/v1/employees/${me}/access/apply-template`, {
        templateId: w.A.template,
        expectedPermissionsVersion: v,
        reason,
      }),
      await SUPER.put(`/api/v1/employees/${me}/departments`, {
        primaryDepartmentId: w.A.department,
        additionalDepartmentIds: [w.A.otherDepartment],
        reason,
      }),
      await SUPER.post("/api/v1/assignments", {
        resourceType: "HOTEL",
        resourceId: "0193a9f2-6c1e-7b3a-9f00-00000000aa09",
        employeeId: me,
      }),
    ];
    for (const res of results) expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(await fingerprint()).toEqual(before);
  });
});
