/**
 * DATABASE-LEVEL guarantees (real PostgreSQL 16, committed migrations):
 * schema created, audit log append-only, organisation isolation via composite FKs and the
 * owner trigger, seed idempotent and password-free.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { newPrisma, rawQuery, resetDatabase } from "./support/db";
import { seed } from "./support/fixtures";

let prisma: PrismaClient;

beforeAll(async () => {
  await resetDatabase();
  prisma = newPrisma();
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("migrations", () => {
  it("create all 69 tables (15 identity/access + 4 pricing data + 9 CRM + 1 task + 1 supplier + 2 catalogue + 4 hotel rooms, contracts, rates and availability + 3 vehicle rates, charges and availability + 1 managed destination list (SUP-4) + 1 itinerary template (ENG-3) + 3 itinerary + 3 quotation + 2 quotation PDF and sharing + 2 booking + 2 booking services (BOOK-002) + 2 customer payments + 2 payment schedules + 2 payment reminders + 3 supplier bills, payments and reversals (FIN-008) + 6 invoices, lines, credit notes, credit note lines, GST registration addresses and document counters (FIN-004) + 1 cancellation settlement (FIN-006))", async () => {
    const rows = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
      "select count(*) as n from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'",
    );
    expect(Number(rows[0]?.n)).toBe(69);
  });
});

describe("seed", () => {
  it("is idempotent and never creates a password", async () => {
    const first = await seed(prisma);
    expect(first.created).toEqual({
      organization: true,
      departments: 6,
      templates: 6,
      taxRules: 12,
    });
    expect(first.activationUrl).toMatch(
      /^http:\/\/localhost:5173\/activate#token=[A-Za-z0-9_-]{43}$/,
    );

    const counts = async () => ({
      orgs: await prisma.organization.count(),
      depts: await prisma.department.count(),
      templates: await prisma.permissionTemplate.count(),
      items: await prisma.permissionTemplateItem.count(),
      invitations: await prisma.userInvitation.count(),
      users: await prisma.user.count(),
    });
    const before = await counts();
    const second = await seed(prisma);
    expect(second.created).toEqual({
      organization: false,
      departments: 0,
      templates: 0,
      taxRules: 0,
    });
    expect(second.activationUrl).toBeUndefined();
    expect(await counts()).toEqual(before);

    expect(await prisma.user.count({ where: { passwordHash: { not: null } } })).toBe(0);
    expect(await prisma.employeePermission.count()).toBe(0); // owner's access is implicit
    const org = await prisma.organization.findFirstOrThrow();
    expect(org.ownerUserId).toBe(first.ownerUserId);
    // Only the token hash is stored, never the token.
    const inv = await prisma.userInvitation.findFirstOrThrow();
    expect(first.activationUrl).not.toContain(inv.tokenHash);
    expect(inv.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("does not overwrite departments the admin renamed", async () => {
    const org = await prisma.organization.findFirstOrThrow();
    await prisma.department.update({
      where: { organizationId_code: { organizationId: org.id, code: "SALES" } },
      data: { name: "Sales & Bookings" },
    });
    await seed(prisma);
    const d = await prisma.department.findUniqueOrThrow({
      where: { organizationId_code: { organizationId: org.id, code: "SALES" } },
    });
    expect(d.name).toBe("Sales & Bookings");
  });
});

describe("audit log is append-only (database trigger)", () => {
  it("rejects UPDATE, DELETE and TRUNCATE", async () => {
    const row = await prisma.auditLog.findFirstOrThrow();
    await expect(
      rawQuery(`UPDATE "AuditLog" SET action = 'X' WHERE id = $1`, [row.id]),
    ).rejects.toThrow(/append-only/);
    await expect(rawQuery(`DELETE FROM "AuditLog" WHERE id = $1`, [row.id])).rejects.toThrow(
      /append-only/,
    );
    await expect(rawQuery(`TRUNCATE "AuditLog"`)).rejects.toThrow(/append-only/);
    expect(await prisma.auditLog.count({ where: { id: row.id } })).toBe(1);
  });
});

describe("organisation isolation enforced by the database", () => {
  it("rejects a permission row pointing at another organisation's employee", async () => {
    const orgA = await prisma.organization.findFirstOrThrow();
    const ownerEmp = await prisma.employee.findFirstOrThrow({ where: { organizationId: orgA.id } });
    const orgB = await prisma.organization.create({
      data: { legalName: "Other Agency", tradeName: "Other", businessStructure: "PARTNERSHIP" },
    });
    // employeeId belongs to A, organizationId claims B → composite FK must fail.
    await expect(
      prisma.employeePermission.create({
        data: {
          organizationId: orgB.id,
          employeeId: ownerEmp.id,
          module: "hotels",
          action: "view",
          scope: "all",
        },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.departmentMembership.create({
        data: {
          organizationId: orgB.id,
          employeeId: ownerEmp.id,
          departmentId: (
            await prisma.department.findFirstOrThrow({ where: { organizationId: orgA.id } })
          ).id,
        },
      }),
    ).rejects.toThrow();
  });

  it("rejects an organisation owner who belongs to another organisation (trigger)", async () => {
    const orgA = await prisma.organization.findFirstOrThrow({
      where: { legalName: "Ghar Beyond (test)" },
    });
    const orgB = await prisma.organization.findFirstOrThrow({
      where: { legalName: "Other Agency" },
    });
    await expect(
      prisma.organization.update({
        where: { id: orgB.id },
        data: { ownerUserId: orgA.ownerUserId },
      }),
    ).rejects.toThrow();
  });

  it("allows at most one owner per user (unique ownerUserId)", async () => {
    const orgB = await prisma.organization.findFirstOrThrow({
      where: { legalName: "Other Agency" },
    });
    const u = await prisma.user.create({
      data: { organizationId: orgB.id, email: "b-owner@other.test" },
    });
    await prisma.organization.update({ where: { id: orgB.id }, data: { ownerUserId: u.id } });
    const orgC = await prisma.organization.create({
      data: { legalName: "Third", tradeName: "Third", businessStructure: "OTHER" },
    });
    await expect(
      prisma.organization.update({ where: { id: orgC.id }, data: { ownerUserId: u.id } }),
    ).rejects.toThrow();
  });
});
