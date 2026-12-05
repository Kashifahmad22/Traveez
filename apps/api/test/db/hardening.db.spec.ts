/**
 * BE-005 HARDENING integration tests (real PostgreSQL, real HTTP → AuthGuard → DB-loaded principal):
 *   1. Manager hierarchy: self / direct / indirect cycles rejected by the API and by the DB trigger
 *      (raw SQL and concurrent transactions); failed updates leave the hierarchy unchanged.
 *   2. Department members: bounded pagination, stable page boundaries, scope-filtered totals.
 *   3. Security review fixes (D-050): org-wide department structure, invite reach, reactivation
 *      delegation, assignment self-grant and reach, assignment read scope, reapply target scope.
 */
import type { INestApplication } from "@nestjs/common";
import { departmentMembersPageSchema } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { newPrisma, resetDatabase } from "./support/db";
import { activateAndLoginOwner, bootApp, createEmployee, g, login, seed } from "./support/fixtures";
import type { Browser } from "./support/http";

const HOTEL_X = "0193a9f2-6c1e-7b3a-9f00-0000000000a1";
const HOTEL_Y = "0193a9f2-6c1e-7b3a-9f00-0000000000a2";
const HOTEL_Z = "0193a9f2-6c1e-7b3a-9f00-0000000000a3";

let app: INestApplication;
let prisma: PrismaClient;
let orgId: string;
let owner: Browser;

type Key = "HM" | "H2" | "H3" | "T1" | "X1" | "R1" | "R2";
const E = {} as Record<Key, { userId: string; employeeId: string; departmentId: string }>;
const B = {} as Partial<Record<Key, Browser>>;
const DEPT = {} as Record<"SALES" | "HOTELS" | "TRANSPORT", string>;
/** SALES members in expected name order (two share a name; id breaks the tie). */
let salesIds: string[] = [];

const reason = "Hardening test";

async function deptId(code: string): Promise<string> {
  return (
    await prisma.department.findUniqueOrThrow({
      where: { organizationId_code: { organizationId: orgId, code } },
    })
  ).id;
}

async function managers(ids: string[]): Promise<(string | null)[]> {
  const rows = await prisma.employee.findMany({
    where: { id: { in: ids } },
    select: { id: true, managerId: true },
  });
  return ids.map((id) => rows.find((r) => r.id === id)?.managerId ?? null);
}

function patch(b: Browser, employeeId: string, body: object) {
  return b.send("patch", `/api/v1/employees/${employeeId}`, { ...body, reason });
}

beforeAll(async () => {
  await resetDatabase();
  prisma = newPrisma();
  app = await bootApp();
  const s = await seed(prisma);
  orgId = s.organizationId;
  ({ browser: owner } = await activateAndLoginOwner(app, s));
  DEPT.SALES = await deptId("SALES");
  DEPT.HOTELS = await deptId("HOTELS");
  DEPT.TRANSPORT = await deptId("TRANSPORT");

  // Hotel-desk manager: department-scoped admin of employees and hotel assignments.
  E.HM = await createEmployee(prisma, orgId, {
    email: "hm@ghar.test",
    name: "Hema Manager",
    departmentCode: "HOTELS",
    grants: [
      g("employees", "view", "department"),
      g("employees", "edit", "department"),
      g("employees", "create", "department"),
      g("hotels", "view", "department"),
      g("hotels", "assign", "department"),
    ],
  });
  E.H2 = await createEmployee(prisma, orgId, {
    email: "h2@ghar.test",
    name: "Hari Hotels",
    departmentCode: "HOTELS",
    grants: [g("hotels", "view", "assigned")],
  });
  // Primary HOTELS, additional SALES: visible to HM inside the SALES member list.
  E.H3 = await createEmployee(prisma, orgId, {
    email: "h3@ghar.test",
    name: "Zoya Hotels",
    departmentCode: "HOTELS",
    grants: [g("hotels", "view", "assigned")],
  });
  await prisma.departmentMembership.create({
    data: { organizationId: orgId, employeeId: E.H3.employeeId, departmentId: DEPT.SALES },
  });
  // Holds hotels.view but sits in TRANSPORT: outside HM's reach.
  E.T1 = await createEmployee(prisma, orgId, {
    email: "t1@ghar.test",
    name: "Tara Transport",
    departmentCode: "TRANSPORT",
    grants: [g("hotels", "view", "assigned")],
  });
  // Org-wide employee viewer with no hotel access at all.
  E.X1 = await createEmployee(prisma, orgId, {
    email: "x1@ghar.test",
    name: "Xavier Transport Admin",
    departmentCode: "TRANSPORT",
    grants: [g("employees", "view", "all"), g("transport", "view", "all")],
  });
  // Deactivation targets: R1 holds more than HM may grant, R2 holds less.
  E.R1 = await createEmployee(prisma, orgId, {
    email: "r1@ghar.test",
    name: "Rohan Restricted",
    departmentCode: "HOTELS",
    grants: [g("hotels", "view", "all")],
  });
  E.R2 = await createEmployee(prisma, orgId, {
    email: "r2@ghar.test",
    name: "Rina Reachable",
    departmentCode: "HOTELS",
    grants: [g("hotels", "view", "assigned")],
  });

  const names = ["Bina", "Arun", "Chetan", "Arun", "Esha", "Dev", "Farah"];
  const created: { id: string; name: string }[] = [];
  for (const [i, name] of names.entries()) {
    const e = await createEmployee(prisma, orgId, {
      email: `s${i}@ghar.test`,
      name,
      departmentCode: "SALES",
    });
    created.push({ id: e.employeeId, name });
  }
  salesIds = created
    .sort((a, b) => (a.name === b.name ? (a.id < b.id ? -1 : 1) : a.name < b.name ? -1 : 1))
    .map((e) => e.id);

  B.HM = await login(app, "hm@ghar.test");
  B.H2 = await login(app, "h2@ghar.test");
  B.T1 = await login(app, "t1@ghar.test");
  B.X1 = await login(app, "x1@ghar.test");
}, 120_000);

afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

// ---- 1. Manager hierarchy ----------------------------------------------------

describe("manager hierarchy", () => {
  let a: string, b: string, c: string;
  beforeAll(() => {
    [a, b, c] = salesIds as [string, string, string];
  });

  it("builds a valid chain A ← B ← C through the API", async () => {
    expect((await patch(owner, b, { managerId: a })).status).toBe(200);
    expect((await patch(owner, c, { managerId: b })).status).toBe(200);
    expect(await managers([a, b, c])).toEqual([null, a, b]);
  });

  it("rejects self-management with 400 self_manager and changes nothing", async () => {
    const before = await prisma.auditLog.count({ where: { action: "EMPLOYEE_PROFILE_UPDATED" } });
    const r = await patch(owner, a, { managerId: a });
    expect(r.status).toBe(400);
    expect(r.body.fieldErrors).toEqual([expect.objectContaining({ code: "self_manager" })]);
    expect(await managers([a, b, c])).toEqual([null, a, b]);
    expect(await prisma.auditLog.count({ where: { action: "EMPLOYEE_PROFILE_UPDATED" } })).toBe(
      before,
    );
  });

  it("rejects a direct cycle (A → B while B → A) and changes nothing", async () => {
    const r = await patch(owner, a, { managerId: b });
    expect(r.status).toBe(400);
    expect(r.body.fieldErrors).toEqual([expect.objectContaining({ code: "manager_cycle" })]);
    expect(await managers([a, b, c])).toEqual([null, a, b]);
  });

  it("rejects an indirect cycle (A → C while C → B → A), even bundled with other edits", async () => {
    const before = await prisma.auditLog.count({ where: { action: "EMPLOYEE_PROFILE_UPDATED" } });
    const r = await patch(owner, a, { managerId: c, designation: "Should not stick" });
    expect(r.status).toBe(400);
    expect(r.body.fieldErrors).toEqual([expect.objectContaining({ code: "manager_cycle" })]);
    expect(await managers([a, b, c])).toEqual([null, a, b]);
    const rowA = await prisma.employee.findUniqueOrThrow({ where: { id: a } });
    expect(rowA.designation).toBeNull();
    expect(await prisma.auditLog.count({ where: { action: "EMPLOYEE_PROFILE_UPDATED" } })).toBe(
      before,
    );
  });

  it("still allows re-parenting that keeps the tree acyclic (C → A)", async () => {
    expect((await patch(owner, c, { managerId: a })).status).toBe(200);
    expect(await managers([a, b, c])).toEqual([null, a, a]);
    expect((await patch(owner, c, { managerId: b })).status).toBe(200);
  });

  it("the database trigger rejects self and indirect cycles written with raw SQL", async () => {
    await expect(
      prisma.$executeRaw`UPDATE "Employee" SET "managerId" = ${a}::uuid WHERE "id" = ${a}::uuid`,
    ).rejects.toThrow(/Manager hierarchy cycle/);
    await expect(
      prisma.$executeRaw`UPDATE "Employee" SET "managerId" = ${c}::uuid WHERE "id" = ${a}::uuid`,
    ).rejects.toThrow(/Manager hierarchy cycle/);
    expect(await managers([a, b, c])).toEqual([null, a, b]);
  });

  it("serialises concurrent updates: A → D and D → A cannot both commit", async () => {
    const d = salesIds[3] as string;
    const other = newPrisma();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let firstWritten!: () => void;
    const written = new Promise<void>((r) => (firstWritten = r));
    try {
      const t1 = prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`UPDATE "Employee" SET "managerId" = ${d}::uuid WHERE "id" = ${a}::uuid`;
          firstWritten();
          await gate;
        },
        { timeout: 20_000 },
      );
      await written;
      // Blocks on the per-organisation advisory lock until t1 commits, then sees A → D.
      const t2 = other.$executeRaw`UPDATE "Employee" SET "managerId" = ${a}::uuid WHERE "id" = ${d}::uuid`;
      const t2Settled = t2.then(
        () => "committed",
        (e: unknown) => (String(e).includes("Manager hierarchy cycle") ? "cycle" : String(e)),
      );
      await new Promise((r) => setTimeout(r, 300));
      release();
      await t1;
      expect(await t2Settled).toBe("cycle");
      expect(await managers([a, d])).toEqual([d, null]);
    } finally {
      await other.$disconnect();
      await prisma.employee.update({ where: { id: a }, data: { managerId: null } });
    }
  });
});

// ---- 2. Department member pagination ------------------------------------------

describe("department members pagination", () => {
  const url = (q: string) => `/api/v1/departments/${DEPT.SALES}/members${q}`;

  it("returns bounded pages ordered by name then id, with a stable total", async () => {
    const expected = [...salesIds, E.H3.employeeId]; // "Zoya Hotels" sorts last
    const seen: string[] = [];
    for (const page of [1, 2, 3]) {
      const r = await owner.get(url(`?page=${page}&pageSize=3`));
      expect(r.status).toBe(200);
      const body = departmentMembersPageSchema.parse(r.body);
      expect(body).toMatchObject({ page, pageSize: 3, total: 8 });
      expect(body.items.length).toBe(page === 3 ? 2 : 3);
      seen.push(...body.items.map((m) => m.employeeId));
    }
    expect(seen).toEqual(expected);
    const beyond = await owner.get(url("?page=4&pageSize=3"));
    expect(beyond.body).toEqual({ items: [], page: 4, pageSize: 3, total: 8 });
  });

  it("defaults to page 1 / 25 and rejects out-of-range or unknown parameters", async () => {
    const r = await owner.get(url(""));
    expect(r.body).toMatchObject({ page: 1, pageSize: 25, total: 8 });
    expect((await owner.get(url("?pageSize=101"))).status).toBe(400);
    expect((await owner.get(url("?pageSize=0"))).status).toBe(400);
    expect((await owner.get(url("?page=0"))).status).toBe(400);
    expect((await owner.get(url("?limit=5"))).status).toBe(400);
  });

  it("never returns or counts members outside the caller's employees.view scope", async () => {
    // HM is department-scoped in HOTELS: among SALES members only H3 (primary HOTELS) is visible.
    const r = await B.HM?.get(url("?page=1&pageSize=1"));
    expect(r?.body).toEqual({
      items: [expect.objectContaining({ employeeId: E.H3.employeeId, isPrimary: false })],
      page: 1,
      pageSize: 1,
      total: 1,
    });
    expect((await B.HM?.get(url("?page=2&pageSize=1")))?.body.items).toEqual([]);
    // H2 holds no employees.view at all.
    expect((await B.H2?.get(url("")))?.status).toBe(403);
  });
});

// ---- 3. Security review fixes -------------------------------------------------

describe("departments are organisation-wide structure", () => {
  it("a department-scoped admin cannot create, rename or archive departments", async () => {
    const c = await B.HM?.post("/api/v1/departments", { name: "Hotels Annex", code: "ANNEX" });
    expect(c?.status).toBe(403);
    const u = await B.HM?.send("patch", `/api/v1/departments/${DEPT.HOTELS}`, {
      name: "Renamed",
      reason,
    });
    expect(u?.status).toBe(403);
    const a = await B.HM?.post(`/api/v1/departments/${DEPT.SALES}/archive`, { reason });
    expect(a?.status).toBe(403);
    expect(await prisma.department.count({ where: { code: "ANNEX" } })).toBe(0);
    expect((await prisma.department.findUniqueOrThrow({ where: { id: DEPT.HOTELS } })).name).toBe(
      "Hotel Management",
    );
  });
});

describe("invite reach", () => {
  it("a department-scoped creator may only invite into their own departments", async () => {
    const out = await B.HM?.post("/api/v1/employees/invite", {
      name: "Out Of Reach",
      email: "outofreach@ghar.test",
      primaryDepartmentId: DEPT.SALES,
    });
    expect(out?.status).toBe(400);
    expect(out?.body.fieldErrors).toEqual([
      expect.objectContaining({ code: "department_out_of_scope" }),
    ]);
    expect(await prisma.user.count({ where: { email: "outofreach@ghar.test" } })).toBe(0);
    const ok = await B.HM?.post("/api/v1/employees/invite", {
      name: "Within Reach",
      email: "withinreach@ghar.test",
      primaryDepartmentId: DEPT.HOTELS,
    });
    expect(ok?.status).toBe(201);
  });
});

describe("reactivation delegation", () => {
  it("a delegated admin cannot restore access broader than their own", async () => {
    for (const k of ["R1", "R2"] as const) {
      const d = await owner.post(`/api/v1/employees/${E[k].employeeId}/deactivate`, { reason });
      expect(d.status).toBe(200);
    }
    const denied = await B.HM?.post(`/api/v1/employees/${E.R1.employeeId}/reactivate`, {
      reason,
    });
    expect(denied?.status).toBe(403);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: E.R1.userId } })).status).toBe(
      "DEACTIVATED",
    );
    const ok = await B.HM?.post(`/api/v1/employees/${E.R2.employeeId}/reactivate`, { reason });
    expect(ok?.status).toBe(200);
    const byOwner = await owner.post(`/api/v1/employees/${E.R1.employeeId}/reactivate`, {
      reason,
    });
    expect(byOwner.status).toBe(200);
  });
});

describe("assignments: no self-grant, bounded reach, scoped reads", () => {
  const create = (b: Browser | undefined, resourceId: string, employeeId: string) =>
    b?.post("/api/v1/assignments", { resourceType: "HOTEL", resourceId, employeeId });

  it("non-owners cannot assign a resource to themselves", async () => {
    const r = await create(B.HM, HOTEL_X, E.HM.employeeId);
    expect(r?.status).toBe(403);
    expect(await prisma.resourceAssignment.count({ where: { employeeId: E.HM.employeeId } })).toBe(
      0,
    );
  });

  it("below scope all, the assignee must be in one of the caller's departments", async () => {
    const out = await create(B.HM, HOTEL_X, E.T1.employeeId);
    expect(out?.status).toBe(400);
    expect(out?.body.fieldErrors).toEqual([expect.objectContaining({ code: "invalid_assignee" })]);
    const ok = await create(B.HM, HOTEL_X, E.H2.employeeId);
    expect(ok?.status).toBe(201);
  });

  it("transfers obey the same rules (no self, no out-of-reach target)", async () => {
    const a = await prisma.resourceAssignment.findFirstOrThrow({
      where: { resourceId: HOTEL_X, employeeId: E.H2.employeeId, unassignedAt: null },
    });
    const self = await B.HM?.post(`/api/v1/assignments/${a.id}/transfer`, {
      toEmployeeId: E.HM.employeeId,
      reason,
    });
    expect(self?.status).toBe(403);
    const out = await B.HM?.post(`/api/v1/assignments/${a.id}/transfer`, {
      toEmployeeId: E.T1.employeeId,
      reason,
    });
    expect(out?.status).toBe(400);
    expect(
      (await prisma.resourceAssignment.findUniqueOrThrow({ where: { id: a.id } })).unassignedAt,
    ).toBeNull();
  });

  it("the owner may still assign anyone, including across departments", async () => {
    expect((await create(owner, HOTEL_Y, E.T1.employeeId))?.status).toBe(201);
    expect((await create(owner, HOTEL_Z, E.HM.employeeId))?.status).toBe(201);
  });

  it("assignees of a resource are only visible inside hotels.view record scope", async () => {
    const q = (id: string) => `/api/v1/assignments?resourceType=HOTEL&resourceId=${id}`;
    // T1 (hotels.view assigned, TRANSPORT) is not an assignee of HOTEL_X.
    const hidden = await B.T1?.get(q(HOTEL_X));
    expect(hidden?.status).toBe(404);
    // …but is an assignee of HOTEL_Y.
    expect((await B.T1?.get(q(HOTEL_Y)))?.status).toBe(200);
    // H2 is the assignee of HOTEL_X; HM sees it through department scope; owner sees all.
    expect((await B.H2?.get(q(HOTEL_X)))?.body).toHaveLength(1);
    expect((await B.HM?.get(q(HOTEL_X)))?.body).toHaveLength(1);
    // HOTEL_Y's assignee is in TRANSPORT: outside HM's department scope.
    expect((await B.HM?.get(q(HOTEL_Y)))?.status).toBe(404);
    expect((await owner.get(q(HOTEL_Y))).body).toHaveLength(1);
    // X1 holds no hotels.view at all.
    expect((await B.X1?.get(q(HOTEL_X)))?.status).toBe(403);
  });

  it("an employee's assignment history only lists modules the caller may view", async () => {
    const url = `/api/v1/employees/${E.H2.employeeId}/assignments`;
    expect((await owner.get(url)).body).toHaveLength(1);
    const x = await B.X1?.get(url);
    expect(x?.status).toBe(200);
    expect(x?.body).toEqual([]);
    const filtered = await B.X1?.get(`${url}?resourceType=HOTEL`);
    expect(filtered?.body).toEqual([]);
  });
});

describe("template re-apply targets", () => {
  it("default targets stay inside the caller's scope; the caller's own access is never changed", async () => {
    const t = await prisma.permissionTemplate.create({
      data: { organizationId: orgId, name: "Hotel desk basics" },
    });
    await prisma.permissionTemplateItem.create({
      data: {
        organizationId: orgId,
        templateId: t.id,
        module: "hotels",
        action: "view",
        scope: "assigned",
      },
    });
    const outOfScope = salesIds[0] as string;
    await prisma.employee.updateMany({
      where: { id: { in: [E.H2.employeeId, E.HM.employeeId, outOfScope] } },
      data: { templateAppliedId: t.id },
    });
    const hmBefore = await prisma.employeePermission.findMany({
      where: { employeeId: E.HM.employeeId },
      orderBy: [{ module: "asc" }, { action: "asc" }],
    });
    const r = await B.HM?.post(`/api/v1/permission-templates/${t.id}/reapply`, {
      mode: "replace",
      reason,
    });
    expect(r?.status).toBe(200);
    const results = r?.body.results as { employeeId: string; outcome: string; reason?: string }[];
    const ids = results.map((x) => x.employeeId);
    expect(ids).not.toContain(outOfScope);
    expect(ids.sort()).toEqual([E.H2.employeeId, E.HM.employeeId].sort());
    expect(results.find((x) => x.employeeId === E.HM.employeeId)).toMatchObject({
      outcome: "SKIPPED",
      reason: "SELF_EDIT",
    });
    expect(
      await prisma.employeePermission.findMany({
        where: { employeeId: E.HM.employeeId },
        orderBy: [{ module: "asc" }, { action: "asc" }],
      }),
    ).toEqual(hmBefore);
  });

  it("no access-changing endpoint lets a delegated admin edit their own access", async () => {
    const me = E.HM.employeeId;
    const cur = await B.HM?.get(`/api/v1/employees/${me}/access`);
    const v = cur?.body.permissionsVersion as number;
    const put = await B.HM?.put(`/api/v1/employees/${me}/access`, {
      grants: [...(cur?.body.grants ?? []), g("hotels", "edit", "department")],
      sensitive: [],
      maxDiscountBps: 0,
      expectedPermissionsVersion: v,
      reason,
    });
    expect(put?.status).toBe(403);
    const copy = await B.HM?.post(`/api/v1/employees/${me}/access/copy-from`, {
      sourceEmployeeId: E.R1.employeeId,
      expectedPermissionsVersion: v,
      reason,
    });
    expect(copy?.status).toBe(403);
    const deps = await B.HM?.put(`/api/v1/employees/${me}/departments`, {
      primaryDepartmentId: DEPT.HOTELS,
      additionalDepartmentIds: [DEPT.SALES],
      reason,
    });
    expect(deps?.status).toBe(403);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: E.HM.userId } })).permissionsVersion,
    ).toBe(v);
  });
});
