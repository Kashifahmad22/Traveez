/**
 * CRM-1 database guarantees (migration 20261207000000_crm_customers, D-061/D-063/D-064), checked on
 * real PostgreSQL with raw SQL so no application code is involved:
 * - a phone number belongs to at most one customer per organisation (primary or alternate);
 * - exactly one primary number per customer; isPrimary is TRUE or NULL, never FALSE;
 * - at most one PENDING access request per requester and customer; decided requests are complete;
 * - child rows cannot point at another organisation's customer or employee (composite FKs);
 * - customers cannot be deleted or truncated.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { newPrisma, rawQuery, resetDatabase } from "./support/db";
import { createEmployee, seed } from "./support/fixtures";
import { runSeed } from "../../src/db/seed";
import { DATABASE_URL } from "./support/db";

let prisma: PrismaClient;
let orgA: string;
let orgB: string;
let empA: string;
let empA2: string;
let empB: string;

beforeAll(async () => {
  await resetDatabase();
  prisma = newPrisma();
  orgA = (await seed(prisma)).organizationId;
  orgB = (
    await runSeed(prisma, {
      DATABASE_URL,
      APP_ORIGIN: "http://localhost:5173",
      SEED_ORG_LEGAL_NAME: "Org B (test)",
      SEED_ORG_TRADE_NAME: "Org B",
      SEED_OWNER_EMAIL: "owner-b@ghar-b.test",
      SEED_OWNER_NAME: "Owner B",
      SEED_BUSINESS_STRUCTURE: "SOLE_PROPRIETORSHIP",
    })
  ).organizationId;
  empA = (
    await createEmployee(prisma, orgA, {
      email: "a1@ghar.test",
      name: "A1",
      departmentCode: "SALES",
    })
  ).employeeId;
  empA2 = (
    await createEmployee(prisma, orgA, {
      email: "a2@ghar.test",
      name: "A2",
      departmentCode: "SALES",
    })
  ).employeeId;
  empB = (
    await createEmployee(prisma, orgB, {
      email: "b1@ghar-b.test",
      name: "B1",
      departmentCode: "SALES",
    })
  ).employeeId;
}, 120_000);
afterAll(async () => {
  await prisma.$disconnect();
});

async function customer(org: string, owner: string): Promise<string> {
  const id = randomUUID();
  await rawQuery(
    `INSERT INTO "Customer" (id, "organizationId", type, "displayName", "ownerId", "createdById", "updatedAt")
     VALUES ($1, $2, 'INDIVIDUAL', 'Test', $3, $3, now())`,
    [id, org, owner],
  );
  return id;
}

function phone(org: string, customerId: string, e164: string, isPrimary: boolean | null) {
  return rawQuery(
    `INSERT INTO "CustomerPhone" (id, "organizationId", "customerId", "phoneE164", "isPrimary")
     VALUES ($1, $2, $3, $4, $5)`,
    [randomUUID(), org, customerId, e164, isPrimary],
  );
}

function request(
  org: string,
  customerId: string,
  requester: string,
  extra: {
    status?: string;
    isPending?: boolean | null;
    decidedAt?: Date | null;
    assignmentId?: string | null;
  } = {},
) {
  return rawQuery(
    `INSERT INTO "CustomerAccessRequest"
       (id, "organizationId", "customerId", "requesterId", "phoneE164", reason, status, "isPending", "decidedAt", "assignmentId", "updatedAt")
     VALUES ($1, $2, $3, $4, '+919876543210', 'need access', $5, $6, $7, $8, now())`,
    [
      randomUUID(),
      org,
      customerId,
      requester,
      extra.status ?? "PENDING",
      extra.isPending === undefined ? true : extra.isPending,
      extra.decidedAt ?? null,
      extra.assignmentId ?? null,
    ],
  );
}

describe("phone numbers (D-061)", () => {
  it("a number is unique per organisation, whether primary or alternate", async () => {
    const c1 = await customer(orgA, empA);
    const c2 = await customer(orgA, empA2);
    await phone(orgA, c1, "+919800000001", true);
    await phone(orgA, c1, "+919800000002", null);
    await expect(phone(orgA, c2, "+919800000001", true)).rejects.toThrow(/unique/i);
    await expect(phone(orgA, c2, "+919800000002", null)).rejects.toThrow(/unique/i);
  });

  it("the same number may exist in another organisation", async () => {
    const a = await customer(orgA, empA);
    const b = await customer(orgB, empB);
    await phone(orgA, a, "+919800000010", true);
    await expect(phone(orgB, b, "+919800000010", true)).resolves.toBeUndefined();
  });

  it("exactly one primary per customer; isPrimary is never FALSE", async () => {
    const c = await customer(orgA, empA);
    await phone(orgA, c, "+919800000020", true);
    await expect(phone(orgA, c, "+919800000021", true)).rejects.toThrow(/unique/i);
    await expect(phone(orgA, c, "+919800000022", false)).rejects.toThrow(/isPrimary_true_or_null/);
    await phone(orgA, c, "+919800000023", null);
    await phone(orgA, c, "+919800000024", null);
  });

  it("only E.164 numbers are stored", async () => {
    const c = await customer(orgA, empA);
    await expect(phone(orgA, c, "9876543210", true)).rejects.toThrow(/phoneE164_format/);
  });

  it("a phone row cannot point at another organisation's customer", async () => {
    const b = await customer(orgB, empB);
    await expect(phone(orgA, b, "+919800000030", true)).rejects.toThrow(/foreign key/i);
  });
});

describe("customers (D-064)", () => {
  it("cannot be owned by another organisation's employee", async () => {
    await expect(customer(orgA, empB)).rejects.toThrow(/foreign key/i);
  });

  it("are permanent: DELETE and TRUNCATE are blocked", async () => {
    const c = await customer(orgA, empA);
    await expect(rawQuery(`DELETE FROM "Customer" WHERE id = $1`, [c])).rejects.toThrow(
      /permanent/,
    );
    await expect(rawQuery(`TRUNCATE "Customer" CASCADE`)).rejects.toThrow(/permanent/);
  });

  it("tax fields are India-only", async () => {
    const id = randomUUID();
    await expect(
      rawQuery(
        `INSERT INTO "Customer" (id, "organizationId", type, "displayName", "ownerId", "createdById", country, "stateCode", "updatedAt")
         VALUES ($1, $2, 'INDIVIDUAL', 'X', $3, $3, 'AE', '07', now())`,
        [id, orgA, empA],
      ),
    ).rejects.toThrow(/india_only_tax_fields/);
  });
});

describe("access requests (D-063)", () => {
  it("at most one PENDING request per requester and customer; decided ones may repeat", async () => {
    const c = await customer(orgA, empA);
    await request(orgA, c, empA2);
    await expect(request(orgA, c, empA2)).rejects.toThrow(/unique/i);
    const decided = { status: "REJECTED", isPending: null, decidedAt: new Date() };
    await rawQuery(
      `UPDATE "CustomerAccessRequest" SET status = 'CANCELLED', "isPending" = NULL, "decidedAt" = now() WHERE "customerId" = $1`,
      [c],
    );
    await request(orgA, c, empA2);
    await request(orgA, c, empA2, decided);
    await request(orgA, c, empA2, decided);
  });

  it("isPending must match the status", async () => {
    const c = await customer(orgA, empA);
    await expect(request(orgA, c, empA2, { status: "PENDING", isPending: null })).rejects.toThrow(
      /isPending_matches_status/,
    );
    await expect(
      request(orgA, c, empA2, { status: "REJECTED", isPending: true, decidedAt: new Date() }),
    ).rejects.toThrow(/isPending_matches_status/);
  });

  it("decided requests carry decidedAt; APPROVED exactly when an assignment is linked", async () => {
    const c = await customer(orgA, empA);
    await expect(request(orgA, c, empA2, { status: "REJECTED", isPending: null })).rejects.toThrow(
      /decision_complete/,
    );
    await expect(
      request(orgA, c, empA2, { status: "APPROVED", isPending: null, decidedAt: new Date() }),
    ).rejects.toThrow(/assignment_iff_approved/);
    await expect(
      request(orgA, c, empA2, {
        status: "REJECTED",
        isPending: null,
        decidedAt: new Date(),
        assignmentId: randomUUID(),
      }),
    ).rejects.toThrow(/assignment_iff_approved/);
  });

  it("cannot reference another organisation's customer or employee", async () => {
    const a = await customer(orgA, empA);
    const b = await customer(orgB, empB);
    await expect(request(orgA, b, empA2)).rejects.toThrow(/foreign key/i);
    await expect(request(orgA, a, empB)).rejects.toThrow(/foreign key/i);
  });
});
