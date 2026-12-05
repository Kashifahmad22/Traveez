/**
 * ADMIN DIRECTORY integration tests (BE-005 routine part): employee directory, profile edit,
 * departments, read-only audit log, activation status. Real HTTP → real AuthGuard → DB-loaded principal.
 */
import type { INestApplication } from "@nestjs/common";
import {
  auditEventSchema,
  cursorResultSchema,
  departmentSchema,
  employeeSummarySchema,
  notFoundErrorSchema,
  pageResultSchema,
} from "@ghar/contracts";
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
  tokenFrom,
} from "./support/fixtures";
import { Browser } from "./support/http";

const UNKNOWN_ID = "0193a9f2-6c1e-7b3a-9f00-0000000fffff";

let app: INestApplication;
let prisma: PrismaClient;
let orgId: string;
let ownerUserId: string;
let ownerEmployeeId: string;
let owner: Browser;

type Key = "D1" | "A1" | "SX" | "H1" | "X1";
const E = {} as Record<Key, { userId: string; employeeId: string }>;
const B = {} as Record<Key, Browser>;
const DEPT = {} as Record<"SALES" | "HOTELS" | "VISA" | "TMP", string>;
let visaMemberId: string;

/** Strips per-request fields (correlation id, request path) so two 404 bodies can be compared. */
function stable(body: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...body };
  delete copy.correlationId;
  delete copy.instance;
  return copy;
}

async function auditCount(action: string, entityId?: string): Promise<number> {
  return prisma.auditLog.count({
    where: { organizationId: orgId, action, ...(entityId ? { entityId } : {}) },
  });
}

beforeAll(async () => {
  await resetDatabase();
  prisma = newPrisma();
  app = await bootApp();
  const s = await seed(prisma);
  orgId = s.organizationId;
  ({ browser: owner } = await activateAndLoginOwner(app, s));
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
  ownerUserId = org.ownerUserId ?? "";
  ownerEmployeeId = (await prisma.employee.findUniqueOrThrow({ where: { userId: ownerUserId } }))
    .id;

  E.D1 = await createEmployee(prisma, orgId, {
    email: "d1@ghar.test",
    name: "Dana Dept",
    departmentCode: "SALES",
    grants: [g("employees", "view", "department"), g("employees", "edit", "department")],
  });
  E.A1 = await createEmployee(prisma, orgId, {
    email: "a1@ghar.test",
    name: "Asha Own",
    departmentCode: "SALES",
    grants: [g("employees", "view", "own")],
  });
  E.SX = await createEmployee(prisma, orgId, {
    email: "sx@ghar.test",
    name: "Sanjay Sales",
    departmentCode: "SALES",
  });
  E.H1 = await createEmployee(prisma, orgId, {
    email: "h1@ghar.test",
    name: "Hari Hotel",
    departmentCode: "HOTELS",
  });
  E.X1 = await createEmployee(prisma, orgId, {
    email: "x1@ghar.test",
    name: "Xavier All",
    departmentCode: "TRANSPORT",
    grants: [
      g("employees", "view", "all"),
      g("employees", "edit", "all"),
      g("employees", "create", "all"),
    ],
  });
  for (const k of ["D1", "A1", "SX", "H1", "X1"] as const)
    B[k] = await login(app, `${k.toLowerCase()}@ghar.test`);

  for (const code of ["SALES", "HOTELS"] as const) {
    DEPT[code] = (
      await prisma.department.findUniqueOrThrow({
        where: { organizationId_code: { organizationId: orgId, code } },
      })
    ).id;
  }
});

afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

describe("employee directory: list scoping", () => {
  it("owner sees every employee in the organisation", async () => {
    const total = await prisma.employee.count({ where: { organizationId: orgId } });
    const r = await owner.get("/api/v1/employees?pageSize=100");
    expect(r.status).toBe(200);
    pageResultSchema(employeeSummarySchema).parse(r.body);
    expect(r.body.total).toBe(total);
    expect(r.body.items.map((i: { id: string }) => i.id)).toContain(ownerEmployeeId);
    const ownerRow = r.body.items.find((i: { id: string }) => i.id === ownerEmployeeId);
    expect(ownerRow.isOwner).toBe(true);
  });

  it("department scope sees own-primary-department employees plus self, and the total follows", async () => {
    const r = await B.D1.get("/api/v1/employees?pageSize=100");
    expect(r.status).toBe(200);
    const ids = r.body.items.map((i: { id: string }) => i.id).sort();
    expect(ids).toEqual([E.A1.employeeId, E.D1.employeeId, E.SX.employeeId].sort());
    expect(r.body.total).toBe(3);

    const paged = await B.D1.get("/api/v1/employees?pageSize=1&page=2");
    expect(paged.body.items).toHaveLength(1);
    expect(paged.body.total).toBe(3);
  });

  it("own scope sees only self", async () => {
    const r = await B.A1.get("/api/v1/employees?pageSize=100");
    expect(r.body.items.map((i: { id: string }) => i.id)).toEqual([E.A1.employeeId]);
    expect(r.body.total).toBe(1);
  });

  it("filters cannot widen scope", async () => {
    const byDept = await B.D1.get(`/api/v1/employees?departmentId=${DEPT.HOTELS}`);
    expect(byDept.body.items).toEqual([]);
    expect(byDept.body.total).toBe(0);
    const byName = await B.D1.get("/api/v1/employees?q=hari");
    expect(byName.body.total).toBe(0);
  });

  it("filters narrow within scope (status, q case-insensitive)", async () => {
    const r = await B.D1.get("/api/v1/employees?q=SANJAY&status=ACTIVE");
    expect(r.body.items.map((i: { id: string }) => i.id)).toEqual([E.SX.employeeId]);
  });
});

describe("employee detail", () => {
  it("out-of-scope employee gives the same 404 as a random id", async () => {
    const outOfScope = await B.D1.get(`/api/v1/employees/${E.H1.employeeId}`);
    const random = await B.D1.get(`/api/v1/employees/${UNKNOWN_ID}`);
    expect(outOfScope.status).toBe(404);
    expect(random.status).toBe(404);
    notFoundErrorSchema.parse(outOfScope.body);
    expect(stable(outOfScope.body)).toEqual(stable(random.body));
  });

  it("in-scope employee returns the detail; owner profile reports isOwner", async () => {
    const r = await B.D1.get(`/api/v1/employees/${E.A1.employeeId}`);
    expect(r.status).toBe(200);
    expect(r.body.isOwner).toBe(false);
    expect(r.body.departments).toEqual([
      expect.objectContaining({ departmentName: "Sales", isPrimary: true }),
    ]);
    expect(r.body).not.toHaveProperty("passwordHash");
    const o = await owner.get(`/api/v1/employees/${ownerEmployeeId}`);
    expect(o.body.isOwner).toBe(true);
  });

  it("malformed id is a 404, not a validation error", async () => {
    const r = await owner.get("/api/v1/employees/not-a-uuid");
    expect(r.status).toBe(404);
  });
});

describe("profile update", () => {
  it("works for an in-scope employee and writes exactly one audit row", async () => {
    const before = await auditCount("EMPLOYEE_PROFILE_UPDATED", E.A1.employeeId);
    const r = await owner.send("patch", `/api/v1/employees/${E.A1.employeeId}`, {
      designation: "Senior Sales",
      reason: "Promotion review",
    });
    expect(r.status).toBe(200);
    expect(r.body.designation).toBe("Senior Sales");
    expect(await auditCount("EMPLOYEE_PROFILE_UPDATED", E.A1.employeeId)).toBe(before + 1);
    const row = await prisma.auditLog.findFirstOrThrow({
      where: {
        organizationId: orgId,
        action: "EMPLOYEE_PROFILE_UPDATED",
        entityId: E.A1.employeeId,
      },
      orderBy: { at: "desc" },
    });
    expect(row.before).toEqual({ designation: null });
    expect(row.after).toEqual({ designation: "Senior Sales" });
    expect(row.reason).toBe("Promotion review");
  });

  it("a non-owner editing the owner gets 404 even with employees.edit at scope all", async () => {
    const r = await B.X1.send("patch", `/api/v1/employees/${ownerEmployeeId}`, {
      designation: "Hijacked",
      reason: "Attempted takeover",
    });
    expect(r.status).toBe(404);
    const o = await prisma.employee.findUniqueOrThrow({ where: { id: ownerEmployeeId } });
    expect(o.designation).not.toBe("Hijacked");
  });

  it("department-scoped editor can edit in-scope, not out-of-scope", async () => {
    const ok = await B.D1.send("patch", `/api/v1/employees/${E.SX.employeeId}`, {
      designation: "Sales Lead",
      reason: "Team reshuffle",
    });
    expect(ok.status).toBe(200);
    const no = await B.D1.send("patch", `/api/v1/employees/${E.H1.employeeId}`, {
      designation: "Nope",
      reason: "Out of scope",
    });
    expect(no.status).toBe(404);
  });

  it("a bad managerId is a 400, unknown or self", async () => {
    const unknown = await owner.send("patch", `/api/v1/employees/${E.A1.employeeId}`, {
      managerId: UNKNOWN_ID,
      reason: "Assign manager",
    });
    expect(unknown.status).toBe(400);
    expect(unknown.body.fieldErrors[0].path).toBe("managerId");

    const self = await owner.send("patch", `/api/v1/employees/${E.A1.employeeId}`, {
      managerId: E.A1.employeeId,
      reason: "Assign manager",
    });
    expect(self.status).toBe(400);
  });

  it("a duplicate employeeCode is a 400", async () => {
    await owner.send("patch", `/api/v1/employees/${E.SX.employeeId}`, {
      employeeCode: "EMP-100",
      reason: "Assign code",
    });
    const dup = await owner.send("patch", `/api/v1/employees/${E.A1.employeeId}`, {
      employeeCode: "EMP-100",
      reason: "Assign code",
    });
    expect(dup.status).toBe(400);
    expect(dup.body.fieldErrors[0]).toMatchObject({ path: "employeeCode", code: "duplicate" });
  });
});

describe("departments", () => {
  it("creating a department needs employees.create (denied for D1)", async () => {
    const r = await B.D1.post("/api/v1/departments", { name: "Nope", code: "NOPE" });
    expect(r.status).toBe(403);
    expect(r.body.requiredPermission).toBe("employees.create");
  });

  it("create, duplicate, rename, and audit each mutation", async () => {
    const created = await owner.post("/api/v1/departments", { name: "Visa Desk", code: "VISA" });
    expect(created.status).toBe(201);
    departmentSchema.parse(created.body);
    expect(created.body).toMatchObject({ name: "Visa Desk", code: "VISA", archived: false });
    const visaId = created.body.id as string;
    DEPT.VISA = visaId;
    expect(await auditCount("DEPARTMENT_CREATED", visaId)).toBe(1);

    const dup = await owner.post("/api/v1/departments", { name: "Visa Desk", code: "VISA" });
    expect(dup.status).toBe(400);
    const codes = dup.body.fieldErrors.map((f: { code: string }) => f.code);
    expect(codes).toEqual(["duplicate", "duplicate"]);

    const renamed = await owner.send("patch", `/api/v1/departments/${visaId}`, {
      name: "Visa Desk Ops",
      reason: "Clearer name",
    });
    expect(renamed.status).toBe(200);
    expect(renamed.body.name).toBe("Visa Desk Ops");
    expect(await auditCount("DEPARTMENT_UPDATED", visaId)).toBe(1);

    const clash = await owner.send("patch", `/api/v1/departments/${visaId}`, {
      name: "Sales",
      reason: "Clash test",
    });
    expect(clash.status).toBe(400);

    await owner.post("/api/v1/departments", { name: "Tmp Desk", code: "TMPDESK" });
    DEPT.TMP = (
      await prisma.department.findUniqueOrThrow({
        where: { organizationId_code: { organizationId: orgId, code: "TMPDESK" } },
      })
    ).id;
  });

  it("archive is refused while an active member exists, then succeeds when empty", async () => {
    const member = await createEmployee(prisma, orgId, {
      email: "visa1@ghar.test",
      name: "Vi Member",
      departmentCode: "VISA",
    });
    visaMemberId = member.employeeId;
    const refused = await owner.post(`/api/v1/departments/${DEPT.VISA}/archive`, {
      reason: "Closing the desk",
    });
    expect(refused.status).toBe(400);
    expect(refused.body.fieldErrors[0].code).toBe("department_in_use");
    expect(await auditCount("DEPARTMENT_ARCHIVED", DEPT.VISA)).toBe(0);

    const ok = await owner.post(`/api/v1/departments/${DEPT.TMP}/archive`, {
      reason: "No longer needed",
    });
    expect(ok.status).toBe(200);
    expect(ok.body.archived).toBe(true);
    expect(await auditCount("DEPARTMENT_ARCHIVED", DEPT.TMP)).toBe(1);

    const active = await owner.get("/api/v1/departments");
    expect(active.body.map((d: { id: string }) => d.id)).not.toContain(DEPT.TMP);
    const all = await owner.get("/api/v1/departments?includeArchived=true");
    expect(all.body.find((d: { id: string }) => d.id === DEPT.TMP)?.archived).toBe(true);
  });

  it("archive ignores members whose user is DEACTIVATED", async () => {
    const member = await prisma.employee.findUniqueOrThrow({ where: { id: visaMemberId } });
    await prisma.user.update({ where: { id: member.userId }, data: { status: "DEACTIVATED" } });
    const ok = await owner.post(`/api/v1/departments/${DEPT.VISA}/archive`, {
      reason: "Desk closed",
    });
    expect(ok.status).toBe(200);
    expect(await auditCount("DEPARTMENT_ARCHIVED", DEPT.VISA)).toBe(1);
  });

  it("members list only shows employees the caller can see", async () => {
    const owners = await owner.get(`/api/v1/departments/${DEPT.SALES}/members`);
    expect(owners.body.items.map((m: { employeeId: string }) => m.employeeId).sort()).toEqual(
      [E.A1.employeeId, E.D1.employeeId, E.SX.employeeId].sort(),
    );
    const dept = await B.D1.get(`/api/v1/departments/${DEPT.SALES}/members`);
    expect(dept.body.items.map((m: { employeeId: string }) => m.employeeId).sort()).toEqual(
      [E.A1.employeeId, E.D1.employeeId, E.SX.employeeId].sort(),
    );
    const own = await B.A1.get(`/api/v1/departments/${DEPT.SALES}/members`);
    expect(own.body.items.map((m: { employeeId: string }) => m.employeeId)).toEqual([
      E.A1.employeeId,
    ]);
    expect(own.body.total).toBe(1);
    const hidden = await B.D1.get(`/api/v1/departments/${DEPT.HOTELS}/members`);
    expect(hidden.body).toEqual({ items: [], page: 1, pageSize: 25, total: 0 });
    const missing = await B.D1.get(`/api/v1/departments/${UNKNOWN_ID}/members`);
    expect(missing.status).toBe(404);
  });
});

describe("audit log (owner only, read-only)", () => {
  it("non-owners get 403 even with employees.* at scope all", async () => {
    for (const k of ["X1", "D1", "A1"] as const) {
      const r = await B[k].get("/api/v1/audit-logs");
      expect(r.status, k).toBe(403);
      const one = await B[k].get(`/api/v1/audit-logs/${UNKNOWN_ID}`);
      expect(one.status, k).toBe(403);
    }
  });

  it("owner filters by action, category, employeeId, actor and module", async () => {
    const byAction = await owner.get("/api/v1/audit-logs?limit=100&action=DEPARTMENT_CREATED");
    expect(byAction.status).toBe(200);
    cursorResultSchema(auditEventSchema).parse(byAction.body);
    expect(byAction.body.items.length).toBe(await auditCount("DEPARTMENT_CREATED"));
    for (const i of byAction.body.items) expect(i.action).toBe("DEPARTMENT_CREATED");

    const byCategory = await owner.get("/api/v1/audit-logs?limit=100&category=departments");
    const deptActions = ["DEPARTMENT_CREATED", "DEPARTMENT_UPDATED", "DEPARTMENT_ARCHIVED"];
    expect(byCategory.body.items.length).toBe(
      await prisma.auditLog.count({
        where: { organizationId: orgId, action: { in: deptActions } },
      }),
    );
    for (const i of byCategory.body.items) expect(i.category).toBe("departments");

    const byEmployee = await owner.get(
      `/api/v1/audit-logs?limit=100&employeeId=${E.A1.employeeId}`,
    );
    expect(byEmployee.body.items.length).toBeGreaterThan(0);
    for (const i of byEmployee.body.items) {
      expect(i.entityType).toBe("Employee");
      expect(i.entityId).toBe(E.A1.employeeId);
    }

    const byActor = await owner.get(
      `/api/v1/audit-logs?limit=100&actorEmployeeId=${ownerEmployeeId}`,
    );
    expect(byActor.body.items.length).toBeGreaterThan(0);
    for (const i of byActor.body.items) {
      expect(i.actorUserId).toBe(ownerUserId);
      expect(i.actorName).not.toBeNull();
    }

    const byModule = await owner.get("/api/v1/audit-logs?limit=100&module=employees");
    expect(byModule.body.items.map((i: { action: string }) => i.action)).toContain(
      "DEPARTMENT_CREATED",
    );
    for (const i of byModule.body.items) expect(i.module).toBe("employees");
  });

  it("module filter maps ASSIGNMENT_* rows through their resource type", async () => {
    await prisma.auditLog.create({
      data: {
        organizationId: orgId,
        actorUserId: ownerUserId,
        action: "ASSIGNMENT_CREATED",
        entityType: "ResourceAssignment",
        after: { resourceType: "HOTEL" },
      },
    });
    await prisma.auditLog.create({
      data: {
        organizationId: orgId,
        actorUserId: ownerUserId,
        action: "LEGACY_THING_HAPPENED",
        entityType: "Legacy",
      },
    });
    const hotels = await owner.get("/api/v1/audit-logs?limit=100&module=hotels");
    const assign = hotels.body.items.find(
      (i: { action: string }) => i.action === "ASSIGNMENT_CREATED",
    );
    expect(assign).toBeDefined();
    expect(assign.module).toBe("hotels");
    const transport = await owner.get("/api/v1/audit-logs?limit=100&module=transport");
    expect(transport.body.items.map((i: { action: string }) => i.action)).not.toContain(
      "ASSIGNMENT_CREATED",
    );
    const system = await owner.get("/api/v1/audit-logs?limit=100&category=system");
    const legacy = system.body.items.find(
      (i: { action: string }) => i.action === "LEGACY_THING_HAPPENED",
    );
    expect(legacy).toMatchObject({ category: "system", module: null });
  });

  it("date range filters on at", async () => {
    const from = new Date(Date.now() - 3600_000).toISOString();
    const recent = await owner.get(`/api/v1/audit-logs?limit=100&from=${encodeURIComponent(from)}`);
    expect(recent.body.items.length).toBeGreaterThan(0);
    for (const i of recent.body.items) expect(i.at >= from).toBe(true);
    const none = await owner.get(
      `/api/v1/audit-logs?limit=100&to=${encodeURIComponent("2000-01-01T00:00:00.000Z")}`,
    );
    expect(none.body.items).toEqual([]);
  });

  it("cursor pagination returns every row exactly once, in the same order as one big page", async () => {
    const all = await owner.get("/api/v1/audit-logs?limit=100");
    const expected: string[] = all.body.items.map((i: { id: string }) => i.id);
    expect(expected.length).toBeGreaterThan(5);
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const url: string = `/api/v1/audit-logs?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const page = await owner.get(url);
      expect(page.status).toBe(200);
      seen.push(...page.body.items.map((i: { id: string }) => i.id));
      cursor = page.body.nextCursor;
      pages++;
    } while (cursor !== null && pages < 1000);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toEqual(expected);
  });

  it("an invalid cursor is a 400", async () => {
    const r = await owner.get("/api/v1/audit-logs?cursor=garbage%21%21");
    expect(r.status).toBe(400);
    expect(r.body.fieldErrors[0].code).toBe("invalid_cursor");
  });

  it("owner can read one event; unknown ids are 404", async () => {
    const list = await owner.get("/api/v1/audit-logs?limit=1");
    const id = list.body.items[0].id as string;
    const one = await owner.get(`/api/v1/audit-logs/${id}`);
    expect(one.status).toBe(200);
    auditEventSchema.parse(one.body);
    expect((await owner.get(`/api/v1/audit-logs/${UNKNOWN_ID}`)).status).toBe(404);
  });

  it("there are no write routes for the audit log", async () => {
    const list = await owner.get("/api/v1/audit-logs?limit=1");
    const id = list.body.items[0].id as string;
    const url = `/api/v1/audit-logs/${id}`;
    expect((await owner.send("delete", url)).status).toBe(404);
    expect((await owner.put(url, { reason: "x" })).status).toBe(404);
    expect((await owner.send("patch", url, { reason: "x" })).status).toBe(404);
    expect((await owner.post("/api/v1/audit-logs", {})).status).toBe(404);
  });
});

describe("activation status", () => {
  it("is PENDING for an invited employee and USED after activation", async () => {
    const inv = await owner.post("/api/v1/employees/invite", {
      name: "New Hire",
      email: "newhire@ghar.test",
      primaryDepartmentId: DEPT.HOTELS,
    });
    expect(inv.status).toBe(201);
    const employeeId = inv.body.employeeId as string;

    const pending = await owner.get(`/api/v1/employees/${employeeId}/activation`);
    expect(pending.status).toBe(200);
    expect(pending.body).toMatchObject({
      status: "INVITED",
      hasPassword: false,
      totpEnabled: false,
      latestInvitation: { state: "PENDING" },
    });

    const act = await new Browser(app).post("/api/v1/auth/activate", {
      token: tokenFrom(inv.body.activationUrl as string),
      password: PASSWORD,
    });
    expect(act.status).toBe(200);

    const used = await owner.get(`/api/v1/employees/${employeeId}/activation`);
    expect(used.body).toMatchObject({
      status: "ACTIVE",
      hasPassword: true,
      latestInvitation: { state: "USED" },
    });
    expect(used.body).not.toHaveProperty("passwordHash");
  });
});
