/**
 * BE-005 security integration tests (real HTTP → real guard → PostgreSQL 16):
 * permission administration, templates, delegation, assignments (assigned scope from real rows),
 * lifecycle, password change, access review, admin-endpoint authorization.
 */
import type { INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listRoutes } from "../../src/access/route-inventory";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { newPrisma, rawQuery, resetDatabase } from "./support/db";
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
import { HARNESS_HOTELS, HARNESS_VENDORS } from "./support/harness.module";
import { Browser } from "./support/http";

let app: INestApplication;
let prisma: PrismaClient;
let orgId: string;
let owner: Browser;
type Who = "H1" | "H2" | "T1" | "S1" | "D" | "N";
const E = {} as Record<Who, { userId: string; employeeId: string; departmentId: string }>;
const B = {} as Record<Who, Browser>;
const dept = async (code: string) =>
  (
    await prisma.department.findUniqueOrThrow({
      where: { organizationId_code: { organizationId: orgId, code } },
    })
  ).id;
const version = async (b: Browser, id: string) =>
  (await b.get(`/api/v1/employees/${id}/access`)).body.permissionsVersion as number;

beforeAll(async () => {
  await resetDatabase();
  prisma = newPrisma();
  app = await bootApp();
  const s = await seed(prisma);
  orgId = s.organizationId;
  ({ browser: owner } = await activateAndLoginOwner(app, s));
  E.H1 = await createEmployee(prisma, orgId, {
    email: "h1@ghar.test",
    name: "Hotel One",
    departmentCode: "HOTELS",
    grants: [g("hotels", "view", "assigned")],
  });
  E.H2 = await createEmployee(prisma, orgId, {
    email: "h2@ghar.test",
    name: "Hotel Two",
    departmentCode: "HOTELS",
    grants: [g("hotels", "view", "assigned")],
  });
  E.T1 = await createEmployee(prisma, orgId, {
    email: "t1@ghar.test",
    name: "Transport One",
    departmentCode: "TRANSPORT",
    grants: [g("transport", "view", "assigned")],
  });
  E.S1 = await createEmployee(prisma, orgId, {
    email: "s1@ghar.test",
    name: "Sales One",
    departmentCode: "SALES",
    grants: [g("employees", "view", "own")],
  });
  // Delegated admin for the HOTELS department: may edit employees there and holds hotels.* at department scope.
  E.D = await createEmployee(prisma, orgId, {
    email: "d@ghar.test",
    name: "Hotel Lead",
    departmentCode: "HOTELS",
    grants: [
      g("employees", "view", "department"),
      g("employees", "edit", "department"),
      g("hotels", "view", "department"),
      g("hotels", "assign", "department"),
    ],
  });
  E.N = await createEmployee(prisma, orgId, {
    email: "n@ghar.test",
    name: "Nobody",
    departmentCode: "SALES",
  });
  for (const k of ["H1", "H2", "T1", "S1", "D", "N"] as const)
    B[k] = await login(app, `${k.toLowerCase()}@ghar.test`);
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

describe("1. admin creates and invites an employee", () => {
  it("invite → activation link → activate → login; no access until granted", async () => {
    const r = await owner.post("/api/v1/employees/invite", {
      name: "Asha",
      email: "asha@ghar.test",
      primaryDepartmentId: await dept("OPS"),
    });
    expect(r.status).toBe(201);
    expect(
      (await owner.get(`/api/v1/employees/${r.body.employeeId}/activation`)).body.latestInvitation
        .state,
    ).toBe("PENDING");
    expect(
      (
        await new Browser(app).post("/api/v1/auth/activate", {
          token: tokenFrom(r.body.activationUrl),
          password: PASSWORD,
        })
      ).status,
    ).toBe(200);
    const asha = await login(app, "asha@ghar.test");
    expect((await asha.get("/api/v1/me")).body.permissions).toEqual([]);
    expect((await asha.get("/api/v1/test/assigned/hotels")).status).toBe(403);
  });
});

describe("2 & 3. self-grant and delegation limits", () => {
  it("an employee cannot change their own permissions (even with employees.edit at scope all)", async () => {
    await prisma.employeePermission.deleteMany({ where: { employeeId: E.S1.employeeId } });
    await prisma.employeePermission.createMany({
      data: [
        {
          organizationId: orgId,
          employeeId: E.S1.employeeId,
          module: "employees",
          action: "edit",
          scope: "all",
        },
        {
          organizationId: orgId,
          employeeId: E.S1.employeeId,
          module: "employees",
          action: "view",
          scope: "all",
        },
      ],
    });
    const s1 = await login(app, "s1@ghar.test"); // employees.edit now requires 2FA → enrolment completed by fixture
    const v = await version(s1, E.S1.employeeId);
    const body = {
      grants: [g("finance", "view", "all")],
      sensitive: [],
      maxDiscountBps: 0,
      expectedPermissionsVersion: v,
      reason: "Give myself finance",
    };
    expect((await s1.put(`/api/v1/employees/${E.S1.employeeId}/access`, body)).status).toBe(403);
    expect(
      (
        await s1.post(`/api/v1/employees/${E.S1.employeeId}/access/copy-from`, {
          sourceEmployeeId: E.D.employeeId,
          expectedPermissionsVersion: v,
          reason: "copy a richer profile",
        })
      ).status,
    ).toBe(403);
    const accounts = (await owner.get("/api/v1/permission-templates")).body.find(
      (t: { name: string }) => t.name === "Accounts",
    );
    expect(
      (
        await s1.post(`/api/v1/employees/${E.S1.employeeId}/access/apply-template`, {
          templateId: accounts.id,
          expectedPermissionsVersion: v,
          reason: "self template",
        })
      ).status,
    ).toBe(403);
    expect(
      await prisma.employeePermission.count({
        where: { employeeId: E.S1.employeeId, module: "finance" },
      }),
    ).toBe(0);
  });

  it("a delegated admin cannot exceed their delegation; preview reports the violations", async () => {
    const d = B.D; // already logged in with TOTP (beforeAll)
    const accounts = (await owner.get("/api/v1/permission-templates")).body.find(
      (t: { name: string }) => t.name === "Accounts",
    );
    const preview = await d.post(`/api/v1/employees/${E.H1.employeeId}/access/preview`, {
      source: "template",
      templateId: accounts.id,
      mode: "merge",
    });
    expect(preview.status).toBe(200);
    expect(preview.body.violations.map((x: { code: string }) => x.code)).toEqual(
      expect.arrayContaining(["GRANT_EXCEEDS_ACTOR", "SENSITIVE_NOT_HELD"]),
    );
    expect(preview.body.sessionsWillBeRevoked).toBe(true);
    const v = await version(d, E.H1.employeeId);
    expect(
      (
        await d.post(`/api/v1/employees/${E.H1.employeeId}/access/apply-template`, {
          templateId: accounts.id,
          expectedPermissionsVersion: v,
          reason: "over-delegate",
        })
      ).status,
    ).toBe(403);
    // Outside their department scope: indistinguishable from missing.
    expect(
      (
        await d.post(`/api/v1/employees/${E.T1.employeeId}/access/preview`, {
          source: "explicit",
          grants: [],
          sensitive: [],
          maxDiscountBps: 0,
        })
      ).status,
    ).toBe(404);
    // Within delegation: allowed.
    const ok = await d.put(`/api/v1/employees/${E.H1.employeeId}/access`, {
      grants: [g("hotels", "view", "assigned"), g("hotels", "view", "assigned")].slice(0, 1),
      sensitive: [],
      maxDiscountBps: 0,
      expectedPermissionsVersion: v,
      reason: "No-op within delegation",
    });
    expect(ok.status).toBe(200);
    // A delegated admin cannot move an employee into a department they don't belong to.
    expect(
      (
        await d.put(`/api/v1/employees/${E.H2.employeeId}/departments`, {
          primaryDepartmentId: await dept("HOTELS"),
          additionalDepartmentIds: [await dept("ACCOUNTS")],
          reason: "Sneak into accounts",
        })
      ).status,
    ).toBe(403);
  });
});

describe("4 & 5. templates update effective access; re-apply merge keeps manual grants", () => {
  it("apply → effective access; merge re-apply keeps manual grants; replace removes them (explicitly)", async () => {
    const tpl = await owner.post("/api/v1/permission-templates", {
      name: "Hotel Desk",
      description: "test",
      grants: [g("hotels", "view", "assigned"), g("hotels", "edit", "assigned")],
      sensitive: [],
      maxDiscountBps: 0,
      reason: "Create hotel desk template",
    });
    expect(tpl.status).toBe(201);
    // Manual extra grant on H2 first.
    let v = await version(owner, E.H2.employeeId);
    await owner.put(`/api/v1/employees/${E.H2.employeeId}/access`, {
      grants: [g("hotels", "view", "assigned"), g("followups", "view", "own")],
      sensitive: [],
      maxDiscountBps: 0,
      expectedPermissionsVersion: v,
      reason: "Manual followups",
    });
    v = await version(owner, E.H2.employeeId);
    const applied = await owner.post(`/api/v1/employees/${E.H2.employeeId}/access/apply-template`, {
      templateId: tpl.body.id,
      expectedPermissionsVersion: v,
      reason: "Apply hotel desk",
    });
    expect(applied.status).toBe(200);
    expect(applied.body.templateAppliedId).toBe(tpl.body.id);
    const keys = (b: { grants: { module: string; action: string }[] }) =>
      b.grants.map((x) => `${x.module}.${x.action}`).sort();
    expect(keys(applied.body)).toEqual(["followups.view", "hotels.edit", "hotels.view"]); // merge kept followups
    // Effective access: H2's live session now has hotels.edit.
    expect(
      (await B.H2.get("/api/v1/me")).body.permissions.map((p: { key: string }) => p.key),
    ).toContain("hotels.edit");

    // Owner changes the template, then re-applies (merge): manual followups stays.
    await owner.put(`/api/v1/permission-templates/${tpl.body.id}`, {
      name: "Hotel Desk",
      description: "test",
      grants: [g("hotels", "view", "department")],
      sensitive: [],
      maxDiscountBps: 0,
      reason: "Widen view, drop edit",
    });
    const merge = await owner.post(`/api/v1/permission-templates/${tpl.body.id}/reapply`, {
      reason: "Roll out template change",
    });
    expect(merge.body.results).toEqual([{ employeeId: E.H2.employeeId, outcome: "UPDATED" }]);
    const afterMerge = await owner.get(`/api/v1/employees/${E.H2.employeeId}/access`);
    expect(keys(afterMerge.body)).toEqual(["followups.view", "hotels.edit", "hotels.view"]);
    expect(
      afterMerge.body.grants.find(
        (x: { module: string; action: string }) => x.module === "hotels" && x.action === "view",
      ).scope,
    ).toBe("department");

    // replace must be explicit and is destructive by design.
    const rep = await owner.post(`/api/v1/permission-templates/${tpl.body.id}/reapply`, {
      mode: "replace",
      reason: "Reset to template exactly",
    });
    expect(rep.body.results[0].outcome).toBe("UPDATED");
    expect(keys((await owner.get(`/api/v1/employees/${E.H2.employeeId}/access`)).body)).toEqual([
      "hotels.view",
    ]);
    // put H2 back to assigned scope for the assignment tests
    v = await version(owner, E.H2.employeeId);
    await owner.put(`/api/v1/employees/${E.H2.employeeId}/access`, {
      grants: [g("hotels", "view", "assigned")],
      sensitive: [],
      maxDiscountBps: 0,
      expectedPermissionsVersion: v,
      reason: "Back to assigned",
    });
  });

  it("apply-template with a stale version → 409; template CRUD is owner-only", async () => {
    const tpl = (await owner.get("/api/v1/permission-templates")).body[0];
    const current = await version(owner, E.H1.employeeId);
    expect(
      (
        await owner.post(`/api/v1/employees/${E.H1.employeeId}/access/apply-template`, {
          templateId: tpl.id,
          expectedPermissionsVersion: current + 7,
          reason: "stale tab",
        })
      ).status,
    ).toBe(409);
    expect(await version(owner, E.H1.employeeId)).toBe(current);
    const d = B.D;
    expect(
      (
        await d.post("/api/v1/permission-templates", {
          name: "X",
          grants: [],
          sensitive: [],
          maxDiscountBps: 0,
          reason: "not owner",
        })
      ).status,
    ).toBe(403);
  });

  it("copy-from copies effective access and records the source", async () => {
    const v = await version(owner, E.N.employeeId);
    const r = await owner.post(`/api/v1/employees/${E.N.employeeId}/access/copy-from`, {
      sourceEmployeeId: E.T1.employeeId,
      expectedPermissionsVersion: v,
      reason: "Same role as T1",
    });
    expect(r.status).toBe(200);
    expect(r.body.grants).toEqual([{ module: "transport", action: "view", scope: "assigned" }]);
    const row = await prisma.auditLog.findFirstOrThrow({
      where: { action: "PERMISSIONS_CHANGED", entityId: E.N.employeeId },
      orderBy: { at: "desc" },
    });
    expect(row.after).toMatchObject({ source: "copy", sourceRef: E.T1.employeeId });
  });
});

describe("6–9. assignments drive visibility (assigned scope, real rows)", () => {
  const [hotelA, hotelB] = HARNESS_HOTELS as [string, string];
  const [vendorA] = HARNESS_VENDORS as [string];

  it("hotel: assigned scope sees only assigned hotels; ending the assignment removes access", async () => {
    expect((await B.H1.get("/api/v1/test/assigned/hotels")).body.items).toEqual([]);
    const a = await owner.post("/api/v1/assignments", {
      resourceType: "HOTEL",
      resourceId: hotelA,
      employeeId: E.H1.employeeId,
      reason: "Owns Sea View",
    });
    expect(a.status).toBe(201);
    expect((await B.H1.get("/api/v1/test/assigned/hotels")).body.items).toEqual([hotelA]);
    expect((await B.H1.get(`/api/v1/test/assigned/hotels/${hotelA}`)).status).toBe(200);
    expect((await B.H1.get(`/api/v1/test/assigned/hotels/${hotelB}`)).status).toBe(404);
    expect((await B.H2.get(`/api/v1/test/assigned/hotels/${hotelA}`)).status).toBe(404); // same dept, not assigned
    expect(
      (await owner.post(`/api/v1/assignments/${a.body.id}/end`, { reason: "Handover" })).status,
    ).toBe(200);
    expect((await B.H1.get(`/api/v1/test/assigned/hotels/${hotelA}`)).status).toBe(404);
  });

  it("transport: assigned scope works the same; hotel staff never see vendors", async () => {
    // The assignment API checks that the vendor is a TRANSPORT supplier of the organisation (SUP-3-BE),
    // so the harness vendor id is a real supplier row here.
    const anyEmployee = await prisma.employee.findFirstOrThrow({
      where: { organizationId: orgId },
      select: { id: true },
    });
    await prisma.supplier.upsert({
      where: { id: vendorA },
      update: {},
      create: {
        id: vendorA,
        organizationId: orgId,
        category: "TRANSPORT",
        name: "Harness vendor A",
        ownerId: anyEmployee.id,
        createdById: anyEmployee.id,
      },
    });
    expect(
      (
        await owner.post("/api/v1/assignments", {
          resourceType: "TRANSPORT_VENDOR",
          resourceId: vendorA,
          employeeId: E.T1.employeeId,
          reason: "Goa cabs",
        })
      ).status,
    ).toBe(201);
    expect((await B.T1.get("/api/v1/test/assigned/vendors")).body.items).toEqual([vendorA]);
    expect((await B.H1.get(`/api/v1/test/assigned/vendors/${vendorA}`)).status).toBe(403);
  });

  it("cross-category assignment is rejected, and a stray row grants nothing", async () => {
    const r = await owner.post("/api/v1/assignments", {
      resourceType: "HOTEL",
      resourceId: hotelA,
      employeeId: E.T1.employeeId,
      reason: "Wrong desk",
    });
    expect(r.status).toBe(400);
    expect(r.body.fieldErrors[0].code).toBe("assignee_lacks_module");
    // Even a row written directly into the DB does not give T1 the hotels module.
    await prisma.resourceAssignment.create({
      data: {
        organizationId: orgId,
        resourceType: "HOTEL",
        resourceId: hotelA,
        employeeId: E.T1.employeeId,
        assignedById: E.T1.employeeId,
      },
    });
    expect((await B.T1.get(`/api/v1/test/assigned/hotels/${hotelA}`)).status).toBe(403);
    expect((await B.T1.get("/api/v1/test/assigned/hotels")).status).toBe(403);
  });

  it("assign permission and scope are enforced; transfers and bulk transfers are audited", async () => {
    // H1 has no hotels.assign
    expect(
      (
        await B.H1.post("/api/v1/assignments", {
          resourceType: "HOTEL",
          resourceId: hotelB,
          employeeId: E.H1.employeeId,
          reason: "Self assign",
        })
      ).status,
    ).toBe(403);
    const d = B.D;
    // D (department scope) creates and then transfers inside the HOTELS department
    const a = await d.post("/api/v1/assignments", {
      resourceType: "HOTEL",
      resourceId: hotelB,
      employeeId: E.H1.employeeId,
      reason: "Lead assigns",
    });
    expect(a.status).toBe(201);
    const t = await d.post(`/api/v1/assignments/${a.body.id}/transfer`, {
      toEmployeeId: E.H2.employeeId,
      reason: "H1 on leave",
    });
    expect(t.status).toBe(200);
    expect((await B.H2.get(`/api/v1/test/assigned/hotels/${hotelB}`)).status).toBe(200);
    expect((await B.H1.get(`/api/v1/test/assigned/hotels/${hotelB}`)).status).toBe(404);
    // D cannot bulk transfer (needs hotels.assign at scope all)
    expect(
      (
        await d.post("/api/v1/assignments/bulk-transfer", {
          fromEmployeeId: E.H2.employeeId,
          toEmployeeId: E.H1.employeeId,
          resourceTypes: ["HOTEL"],
          reason: "Bulk move",
        })
      ).status,
    ).toBe(403);
    const bulk = await owner.post("/api/v1/assignments/bulk-transfer", {
      fromEmployeeId: E.H2.employeeId,
      toEmployeeId: E.H1.employeeId,
      resourceTypes: ["HOTEL"],
      reason: "H2 left the desk",
    });
    expect(bulk.body).toEqual({ transferred: 1 });
    expect((await B.H1.get(`/api/v1/test/assigned/hotels/${hotelB}`)).status).toBe(200);

    const history = await owner.get(
      `/api/v1/employees/${E.H2.employeeId}/assignments?includeEnded=true`,
    );
    expect(history.body.length).toBeGreaterThanOrEqual(1);
    expect(
      history.body.every((x: { unassignedAt: string | null }) => x.unassignedAt !== null),
    ).toBe(true);
    const actions = await prisma.auditLog.findMany({
      where: { entityType: "ResourceAssignment" },
      select: { action: true, after: true },
    });
    expect(actions.map((x) => x.action)).toEqual(
      expect.arrayContaining(["ASSIGNMENT_CREATED", "ASSIGNMENT_ENDED", "ASSIGNMENT_TRANSFERRED"]),
    );
    expect(
      actions.every((x) => typeof (x.after as { resourceType?: string }).resourceType === "string"),
    ).toBe(true);
  });
});

describe("10. deactivated employees retain no access; reactivation restores exactly", () => {
  it("deactivate kills sessions; reactivate requires a new login; grants unchanged", async () => {
    const before = (await owner.get(`/api/v1/employees/${E.T1.employeeId}/access`)).body.grants;
    expect(
      (
        await owner.post(`/api/v1/employees/${E.T1.employeeId}/deactivate`, {
          reason: "Contract ended",
        })
      ).status,
    ).toBe(200);
    expect((await B.T1.get("/api/v1/test/assigned/vendors")).status).toBe(401);
    const re = await owner.post(`/api/v1/employees/${E.T1.employeeId}/reactivate`, {
      reason: "Rehired",
    });
    expect(re.body).toEqual({ status: "ACTIVE" });
    expect((await B.T1.get("/api/v1/me")).status).toBe(401); // old session stays dead
    const t1 = await login(app, "t1@ghar.test");
    expect((await t1.get("/api/v1/test/assigned/vendors")).status).toBe(200);
    expect((await owner.get(`/api/v1/employees/${E.T1.employeeId}/access`)).body.grants).toEqual(
      before,
    );
    expect(
      await prisma.auditLog.count({
        where: { action: "EMPLOYEE_REACTIVATED", entityId: E.T1.employeeId },
      }),
    ).toBe(1);
  });
});

describe("11. audit records cannot be modified or deleted", () => {
  it("no write routes exist for audit logs, and the database blocks UPDATE/DELETE", async () => {
    const writes = listRoutes(app).filter(
      (r) => r.path.startsWith("/audit-logs") && r.method !== "GET",
    );
    expect(writes).toEqual([]);
    const row = await prisma.auditLog.findFirstOrThrow();
    await expect(
      rawQuery(`UPDATE "AuditLog" SET reason = 'x' WHERE id = $1`, [row.id]),
    ).rejects.toThrow(/append-only/);
    await expect(rawQuery(`DELETE FROM "AuditLog" WHERE id = $1`, [row.id])).rejects.toThrow(
      /append-only/,
    );
  });
});

describe("12. unauthorised employees cannot use administrative endpoints", () => {
  it("an employee with no grants is refused everywhere", async () => {
    const tpl = (await owner.get("/api/v1/permission-templates")).body[0];
    const id = E.H1.employeeId;
    const calls: [string, () => Promise<{ status: number }>][] = [
      ["list employees", () => B.N.get("/api/v1/employees")],
      ["templates", () => B.N.get("/api/v1/permission-templates")],
      [
        "preview",
        () =>
          B.N.post(`/api/v1/employees/${id}/access/preview`, {
            source: "explicit",
            grants: [],
            sensitive: [],
            maxDiscountBps: 0,
          }),
      ],
      [
        "apply",
        () =>
          B.N.post(`/api/v1/employees/${id}/access/apply-template`, {
            templateId: tpl.id,
            expectedPermissionsVersion: 0,
            reason: "nope nope",
          }),
      ],
      [
        "reapply",
        () => B.N.post(`/api/v1/permission-templates/${tpl.id}/reapply`, { reason: "nope nope" }),
      ],
      [
        "departments",
        () =>
          B.N.put(`/api/v1/employees/${id}/departments`, {
            primaryDepartmentId: E.H1.departmentId,
            additionalDepartmentIds: [],
            reason: "nope nope",
          }),
      ],
      [
        "assign",
        () =>
          B.N.post("/api/v1/assignments", {
            resourceType: "HOTEL",
            resourceId: HARNESS_HOTELS[0],
            employeeId: id,
            reason: "nope nope",
          }),
      ],
      ["deactivate", () => B.N.post(`/api/v1/employees/${id}/deactivate`, { reason: "nope nope" })],
      ["access review", () => B.N.get(`/api/v1/access-review/employees/${id}`)],
      ["audit", () => B.N.get("/api/v1/audit-logs")],
    ];
    // N got transport.view via copy-from earlier; that grants nothing administrative.
    for (const [name, call] of calls) expect((await call()).status, name).toBe(403);
  });

  it("owner-only endpoints refuse a delegated admin with broad employee rights", async () => {
    const d = B.D;
    expect((await d.get(`/api/v1/access-review/employees/${E.H1.employeeId}`)).status).toBe(403);
    expect((await d.get("/api/v1/audit-logs")).status).toBe(403);
  });
});

describe("access review, membership history, password change", () => {
  it("access review shows effective access, assignments, 2FA and history; marking reviewed is recorded", async () => {
    const r = await owner.get(`/api/v1/access-review/employees/${E.H1.employeeId}`);
    expect(r.status).toBe(200);
    expect(r.body.effective.grants).toEqual([
      { module: "hotels", action: "view", scope: "assigned" },
    ]);
    expect(r.body.assignments.map((a: { resourceId: string }) => a.resourceId)).toContain(
      HARNESS_HOTELS[1],
    );
    expect(r.body.lastReview).toBeNull();
    expect(
      (
        await owner.post(`/api/v1/access-review/employees/${E.H1.employeeId}/reviewed`, {
          notes: "Quarterly review",
        })
      ).status,
    ).toBe(200);
    const again = await owner.get(`/api/v1/access-review/employees/${E.H1.employeeId}`);
    expect(again.body.lastReview.notes).toBe("Quarterly review");
    expect(Array.isArray(again.body.permissionHistory)).toBe(true); // H1's earlier change was a no-op (not audited)
  });

  it("department changes bump the version and appear in membership history", async () => {
    const v = await version(owner, E.H1.employeeId);
    const r = await owner.put(`/api/v1/employees/${E.H1.employeeId}/departments`, {
      primaryDepartmentId: await dept("HOTELS"),
      additionalDepartmentIds: [await dept("OPS")],
      reason: "Covers operations",
    });
    expect(r.status).toBe(200);
    expect(await version(owner, E.H1.employeeId)).toBe(v + 1);
    const h = await owner.get(`/api/v1/employees/${E.H1.employeeId}/departments/history`);
    expect(
      h.body.map(
        (x: { action: string; departmentName: string }) => `${x.action}:${x.departmentName}`,
      ),
    ).toContain("ADDED:Operations");
    const review = await owner.get(`/api/v1/access-review/employees/${E.H1.employeeId}`);
    expect(review.body.permissionHistory.map((x: { action: string }) => x.action)).toContain(
      "DEPARTMENT_MEMBERSHIP_CHANGED",
    );
  });

  it("password change requires the current password and revokes other sessions only", async () => {
    const other = await login(app, "h2@ghar.test");
    const bad = await B.H2.post("/api/v1/auth/password/change", {
      currentPassword: "wrong password!",
      newPassword: "a new strong passphrase",
    });
    expect(bad.status).toBe(400);
    const ok = await B.H2.post("/api/v1/auth/password/change", {
      currentPassword: PASSWORD,
      newPassword: "a new strong passphrase",
    });
    expect(ok.status).toBe(200);
    expect((await B.H2.get("/api/v1/me")).status).toBe(200); // current session survives
    expect((await other.get("/api/v1/me")).status).toBe(401); // other session revoked
    expect(
      (
        await new Browser(app).post("/api/v1/auth/login", {
          email: "h2@ghar.test",
          password: PASSWORD,
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await new Browser(app).post("/api/v1/auth/login", {
          email: "h2@ghar.test",
          password: "a new strong passphrase",
        })
      ).status,
    ).toBe(200);
    void OWNER_EMAIL;
  });
});
