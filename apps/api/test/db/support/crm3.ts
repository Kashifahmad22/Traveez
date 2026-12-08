/**
 * CRM-3-BE database fixtures: one organisation with its owner, a set of employees with explicit
 * grants, a second organisation (for foreign-id checks), and customers inserted directly (fast).
 * Every CRM-3 DB spec boots its own schema through resetDatabase().
 */
import type { INestApplication } from "@nestjs/common";
import type { PermissionGrant } from "@ghar/contracts";
import { runSeed } from "../../../src/db/seed";
import type { PrismaClient } from "../../../src/generated/prisma/client";
import { DATABASE_URL, newPrisma, rawQuery, resetDatabase } from "./db";
import { activateAndLoginOwner, bootApp, createEmployee, g, login, seed } from "./fixtures";
import type { Browser } from "./http";

export { g, rawQuery };
export const API = "/api/v1";
export const REASON = "CRM-3 test";

export interface Person {
  userId: string;
  employeeId: string;
  departmentId: string;
}

export interface Crm3Context {
  app: INestApplication;
  prisma: PrismaClient;
  orgA: string;
  orgB: string;
  /** Owner of organisation A (holds every permission, sees every PRIVATE note). */
  owner: Browser;
  /** B1: an employee of organisation B with every CRM-3 grant at scope all (foreign-id checks). */
  ownerB: Browser;
  /** Employees of organisation A by key, with their logged-in browsers. */
  people: Record<string, Person>;
  browsers: Record<string, Browser>;
  close(): Promise<void>;
}

export const SALES = "SALES";

/** The standard CRM-3 people: grants are explicit per key (see each spec for its use). */
export const STANDARD_PEOPLE: Record<string, PermissionGrant[]> = {
  // Owner of the test customers; author of its PRIVATE notes.
  OWN: [
    g("customers", "view", "own"),
    g("customers", "edit", "own"),
    g("crm", "view", "all"),
    g("crm", "create", "all"),
    g("crm", "edit", "all"),
  ],
  // Sees every customer and every RECORD note; not the owner, not the author of others' notes.
  PEER: [
    g("customers", "view", "all"),
    g("customers", "edit", "all"),
    g("crm", "view", "all"),
    g("crm", "create", "all"),
    g("crm", "edit", "all"),
  ],
  // Customer access without any CRM grant.
  NOCRM: [g("customers", "view", "all"), g("customers", "edit", "all")],
  // May log interactions and notes but not read them.
  CREATE_ONLY: [g("customers", "view", "all"), g("crm", "create", "all")],
  // May read CRM records but not write them.
  VIEW_ONLY: [g("customers", "view", "all"), g("crm", "view", "all")],
  // Customer edit rights only on their own records; sees only what the owner shares by scope.
  OUT: [
    g("customers", "view", "own"),
    g("customers", "edit", "own"),
    g("crm", "view", "all"),
    g("crm", "create", "all"),
    g("crm", "edit", "all"),
  ],
};

export async function setupCrm3(people: Record<string, PermissionGrant[]>): Promise<Crm3Context> {
  await resetDatabase();
  const prisma = newPrisma();
  const app = await bootApp();
  const a = await seed(prisma);
  const orgA = a.organizationId;
  const owner = (await activateAndLoginOwner(app, a)).browser;

  const b = await runSeed(prisma, {
    DATABASE_URL,
    APP_ORIGIN: "http://localhost:5173",
    SEED_ORG_LEGAL_NAME: "Org B (test)",
    SEED_ORG_TRADE_NAME: "Org B",
    SEED_OWNER_EMAIL: "owner-b@ghar-b.test",
    SEED_OWNER_NAME: "Owner B",
    SEED_BUSINESS_STRUCTURE: "SOLE_PROPRIETORSHIP",
  });
  const orgB = b.organizationId;
  await createEmployee(prisma, orgB, {
    email: "b1@ghar-b.test",
    name: "Person B1",
    departmentCode: SALES,
    grants: [
      g("customers", "view", "all"),
      g("customers", "edit", "all"),
      g("crm", "view", "all"),
      g("crm", "create", "all"),
      g("crm", "edit", "all"),
    ],
  });
  const ownerB = await login(app, "b1@ghar-b.test");

  const emp: Record<string, Person> = {};
  const browsers: Record<string, Browser> = {};
  for (const [key, grants] of Object.entries(people)) {
    emp[key] = await createEmployee(prisma, orgA, {
      email: `${key.toLowerCase()}@ghar.test`,
      name: `Person ${key}`,
      departmentCode: SALES,
      grants,
    });
  }
  for (const key of Object.keys(people)) {
    browsers[key] = await login(app, `${key.toLowerCase()}@ghar.test`);
  }
  return {
    app,
    prisma,
    orgA,
    orgB,
    owner,
    ownerB,
    people: emp,
    browsers,
    close: async () => {
      await app.close();
      await prisma.$disconnect();
    },
  };
}

let phoneSeq = 0;
/** A fresh E.164 number for direct inserts (unique per run). */
export const nextPhone = () => `+91963${String(100000 + phoneSeq++).padStart(7, "0")}`;

/** Inserts a customer owned by `owner` directly (the customer API is covered elsewhere). */
export async function insertCustomer(
  ctx: Crm3Context,
  ownerKey: string,
  name: string,
  organizationId = ctx.orgA,
): Promise<string> {
  const o = ctx.people[ownerKey];
  if (!o) throw new Error(`no person ${ownerKey}`);
  const c = await ctx.prisma.customer.create({
    data: {
      organizationId,
      type: "INDIVIDUAL",
      displayName: name,
      ownerId: o.employeeId,
      createdById: o.employeeId,
      departmentId: o.departmentId,
      phones: { create: [{ phoneE164: nextPhone(), isPrimary: true }] },
    },
  });
  return c.id;
}

/** Shorthand for an authenticated call with the CSRF token the browser holds. */
export function call(
  b: Browser,
  method: "get" | "post" | "put" | "patch" | "delete",
  url: string,
  body?: unknown,
) {
  return b.send(method, url, body);
}

export const who = (ctx: Crm3Context, key: string): Browser => {
  const b = ctx.browsers[key];
  if (!b) throw new Error(`no browser ${key}`);
  return b;
};
