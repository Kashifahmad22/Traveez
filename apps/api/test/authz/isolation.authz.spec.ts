/**
 * ORC-004 two-organisation isolation and consistent 404s, on real records in PostgreSQL.
 * - Every `:id` route: a foreign-organisation id, a missing id and a malformed id are
 *   indistinguishable (same status, same problem body) and change nothing — even for the owner.
 * - Same-organisation records outside the caller's scope answer exactly like missing ones.
 * - Foreign ids smuggled into bodies or query parameters are rejected or ignored, never acted on.
 * - No response to one organisation contains any id that belongs to the other.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { login } from "../db/support/fixtures";
import type { Browser } from "../db/support/http";
import { ROUTES, type RouteSpec, routeKey, urlFor, verb } from "./support/route-matrix";
import {
  allStrings,
  buildWorld,
  fingerprint,
  MALFORMED_ID,
  MISSING_ID,
  orgIds,
  RESOURCE_B,
  stable,
  type World,
} from "./support/world";

let w: World;
let DA: Browser;

beforeAll(async () => {
  w = await buildWorld();
  DA = await login(w.app, w.people.DA.email);
}, 180_000);
afterAll(async () => {
  await w.close();
});

const idRoutes = ROUTES.filter((r) => r.idKind !== undefined);
const reason = "ORC-004 isolation";

function callWith(b: Browser, r: RouteSpec, id: string) {
  return b.send(verb(r), urlFor(r, w.refsA, id), r.body?.(w.refsA));
}

describe("consistent 404 across organisations", () => {
  it("owner A: foreign, missing and malformed ids are indistinguishable on every :id route", async () => {
    expect(idRoutes.length).toBe(119);
    const before = await fingerprint();
    for (const r of idRoutes) {
      const kind = r.idKind as NonNullable<RouteSpec["idKind"]>;
      const foreign = await callWith(w.ownerA, r, w.B[kind]);
      const missing = await callWith(w.ownerA, r, MISSING_ID);
      const malformed = await callWith(w.ownerA, r, MALFORMED_ID);
      for (const res of [foreign, missing, malformed]) {
        expect(res.status, routeKey(r)).toBe(404);
        expect(res.headers["content-type"], routeKey(r)).toMatch(/application\/problem\+json/);
      }
      expect(stable(foreign.body), routeKey(r)).toEqual(stable(missing.body));
      expect(stable(malformed.body), routeKey(r)).toEqual(stable(missing.body));
    }
    expect(await fingerprint()).toEqual(before);
  });

  it("owner B cannot read any of organisation A's records by id", async () => {
    for (const r of idRoutes.filter((x) => x.method === "GET")) {
      const res = await callWith(w.ownerB, r, w.A[r.idKind as NonNullable<RouteSpec["idKind"]>]);
      expect(res.status, routeKey(r)).toBe(404);
    }
  });

  it("same organisation, outside the caller's scope: answers exactly like a missing record", async () => {
    // DA administers HOTELS (department scope); SALES_OUT and the SALES assignment are outside it.
    const scoped = idRoutes.filter(
      (r) => r.guard.kind !== "owner" && (r.idKind === "employee" || r.idKind === "assignment"),
    );
    expect(scoped.length).toBe(16);
    const before = await fingerprint();
    for (const r of scoped) {
      const target = r.idKind === "employee" ? w.people.SALES_OUT.employeeId : w.A.assignment;
      const hidden = await callWith(DA, r, target);
      const missing = await callWith(DA, r, MISSING_ID);
      expect(hidden.status, routeKey(r)).toBe(404);
      expect(stable(hidden.body), routeKey(r)).toEqual(stable(missing.body));
    }
    expect(await fingerprint()).toEqual(before);
  });
});

describe("foreign ids in bodies and query parameters", () => {
  async function expectRejected(
    p: Promise<{ status: number; body: Record<string, unknown> }>,
    status: 400 | 404,
    code?: string,
  ) {
    const res = await p;
    expect(res.status).toBe(status);
    if (code) expect(JSON.stringify(res.body.fieldErrors ?? [])).toContain(code);
  }

  it("mutations referencing another organisation's records are refused and change nothing", async () => {
    const o = w.ownerA;
    const before = await fingerprint();
    await expectRejected(
      o.post("/api/v1/assignments", {
        resourceType: "HOTEL",
        resourceId: RESOURCE_B,
        employeeId: w.B.employee,
      }),
      400,
      "invalid_assignee",
    );
    await expectRejected(
      o.post(`/api/v1/assignments/${w.A.assignment}/transfer`, {
        toEmployeeId: w.B.employee,
        reason,
      }),
      400,
      "invalid_assignee",
    );
    await expectRejected(
      o.post("/api/v1/assignments/bulk-transfer", {
        fromEmployeeId: w.A.employee,
        toEmployeeId: w.B.employee,
        resourceTypes: ["HOTEL"],
        reason,
      }),
      400,
    );
    await expectRejected(
      o.post("/api/v1/assignments/bulk-transfer", {
        fromEmployeeId: w.B.employee,
        toEmployeeId: w.A.otherEmployee,
        resourceTypes: ["HOTEL"],
        reason,
      }),
      404,
    );
    await expectRejected(
      o.send("patch", `/api/v1/employees/${w.A.employee}`, { managerId: w.B.employee, reason }),
      400,
      "invalid_manager",
    );
    await expectRejected(
      o.put(`/api/v1/employees/${w.A.employee}/departments`, {
        primaryDepartmentId: w.B.department,
        additionalDepartmentIds: [],
        reason,
      }),
      400,
    );
    await expectRejected(
      o.post("/api/v1/employees/invite", {
        name: "Cross Org",
        email: "cross-org@ghar-a.test",
        primaryDepartmentId: w.B.department,
      }),
      400,
      "invalid_department",
    );
    await expectRejected(
      o.post(`/api/v1/employees/${w.A.employee}/access/apply-template`, {
        templateId: w.B.template,
        expectedPermissionsVersion: 0,
        reason,
      }),
      404,
    );
    await expectRejected(
      o.post(`/api/v1/employees/${w.A.employee}/access/preview`, {
        source: "template",
        templateId: w.B.template,
      }),
      404,
    );
    await expectRejected(
      o.post(`/api/v1/employees/${w.A.employee}/access/copy-from`, {
        sourceEmployeeId: w.B.employee,
        expectedPermissionsVersion: 0,
        reason,
      }),
      404,
    );
    const reapply = await o.post(`/api/v1/permission-templates/${w.A.template}/reapply`, {
      employeeIds: [w.B.employee],
      reason,
    });
    expect(reapply.status).toBe(200);
    expect(reapply.body.results).toEqual([
      expect.objectContaining({ employeeId: w.B.employee, outcome: "SKIPPED" }),
    ]);
    expect(await fingerprint()).toEqual(before);
  });

  it("filters naming another organisation's records return nothing", async () => {
    const o = w.ownerA;
    const emps = await o.get(`/api/v1/employees?departmentId=${w.B.department}`);
    expect(emps.status).toBe(200);
    expect(emps.body).toMatchObject({ items: [], total: 0 });
    const res = await o.get(`/api/v1/assignments?resourceType=HOTEL&resourceId=${RESOURCE_B}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
    const audit = await o.get(`/api/v1/audit-logs?actorEmployeeId=${w.B.owner.employeeId}`);
    expect(audit.status).toBe(200);
    expect(audit.body.items).toEqual([]);
  });
});

describe("no cross-organisation data in any response", () => {
  async function collect(b: Browser, o: typeof w.A): Promise<unknown[]> {
    const urls = [
      "/api/v1/me",
      "/api/v1/employees?pageSize=100",
      "/api/v1/departments?includeArchived=true",
      `/api/v1/departments/${o.department}/members?pageSize=100`,
      `/api/v1/departments/${o.otherDepartment}/members?pageSize=100`,
      "/api/v1/permission-templates",
      `/api/v1/permission-templates/${o.template}`,
      "/api/v1/tax-rules",
      `/api/v1/tax-rules/${o.taxRule}`,
      "/api/v1/exchange-rates",
      "/api/v1/gst-registrations",
      "/api/v1/financial-settings",
      "/api/v1/audit-logs?limit=100",
      `/api/v1/audit-logs/${o.audit}`,
      `/api/v1/employees/${o.employee}`,
      `/api/v1/employees/${o.employee}/access`,
      `/api/v1/employees/${o.employee}/assignments?includeEnded=true`,
      `/api/v1/employees/${o.employee}/departments/history`,
      `/api/v1/employees/${o.employee}/activation`,
      `/api/v1/access-review/employees/${o.employee}`,
      "/api/v1/customers?pageSize=100",
      `/api/v1/customers/${o.customer}`,
      "/api/v1/customers/owner-candidates?pageSize=100",
      `/api/v1/customers/${o.customer}/transfer-candidates?pageSize=100`,
      "/api/v1/customer-access-requests?pageSize=100",
      "/api/v1/customer-access-requests/mine",
      `/api/v1/assignments?resourceType=HOTEL&resourceId=${o === w.A ? "0193a9f2-6c1e-7b3a-9f00-00000000aa01" : RESOURCE_B}`,
    ];
    const bodies: unknown[] = [];
    for (const u of urls) {
      const res = await b.get(u);
      expect(res.status, u).toBe(200);
      bodies.push(res.body);
    }
    return bodies;
  }

  it("organisation A's owner never receives an id belonging to organisation B, and vice versa", async () => {
    const idsA = await orgIds(w.A.organizationId);
    const idsB = await orgIds(w.B.organizationId);
    expect(idsB.size).toBeGreaterThan(20);
    for (const [b, own, foreign] of [
      [w.ownerA, w.A, idsB],
      [w.ownerB, w.B, idsA],
    ] as const) {
      const bodies = await collect(b, own);
      const strings = bodies.flatMap((x) => allStrings(x));
      // The responses are non-trivial (they do carry the caller's own ids)…
      expect(strings.filter((s) => (own === w.A ? idsA : idsB).has(s)).length).toBeGreaterThan(20);
      // …and never a single foreign one.
      expect(strings.filter((s) => foreign.has(s))).toEqual([]);
    }
  });
});
