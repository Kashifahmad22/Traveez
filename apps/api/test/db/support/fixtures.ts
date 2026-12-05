import type { INestApplication } from "@nestjs/common";
import type { PermissionGrant, SensitivePermission } from "@ghar/contracts";
import { createApp } from "../../../src/create-app";
import { runSeed, type SeedResult } from "../../../src/db/seed";
import type { PrismaClient } from "../../../src/generated/prisma/client";
import { hashPassword } from "../../../src/security/password";
import { totpAt } from "../../../src/security/totp";
import { LogCapture } from "../../support/log-capture";
import { testEnv } from "../../support/fixtures";
import { DATABASE_URL } from "./db";
import { Browser } from "./http";
import { HarnessModule } from "./harness.module";

export const OWNER_EMAIL = "owner@ghar.test";
export const PASSWORD = "correct horse battery staple";

export async function bootApp(): Promise<INestApplication> {
  return createApp({
    env: testEnv({ DATABASE_URL }),
    logStream: new LogCapture().stream,
    extraModules: [HarnessModule],
  });
}

export function seed(prisma: PrismaClient): Promise<SeedResult> {
  return runSeed(prisma, {
    DATABASE_URL,
    APP_ORIGIN: "http://localhost:5173",
    SEED_ORG_LEGAL_NAME: "Ghar Beyond (test)",
    SEED_ORG_TRADE_NAME: "Ghar Beyond",
    SEED_OWNER_EMAIL: OWNER_EMAIL,
    SEED_OWNER_NAME: "Owner",
    SEED_BUSINESS_STRUCTURE: "SOLE_PROPRIETORSHIP",
  });
}

export function tokenFrom(activationUrl: string): string {
  const t = new URL(activationUrl).hash.replace(/^#token=/, "");
  if (!t) throw new Error("no token in activation URL");
  return t;
}

/**
 * Real flow: activate via API → login (TOTP enrolment required for the owner) → enrol → ACTIVE.
 * Returns the logged-in browser and the TOTP secret.
 */
export async function activateAndLoginOwner(
  app: INestApplication,
  s: SeedResult,
): Promise<{ browser: Browser; secret: string }> {
  const browser = new Browser(app);
  const act = await browser.post("/api/v1/auth/activate", {
    token: tokenFrom(s.activationUrl ?? ""),
    password: PASSWORD,
  });
  if (act.status !== 200)
    throw new Error(`activation failed: ${act.status} ${JSON.stringify(act.body)}`);
  const login = await browser.post("/api/v1/auth/login", {
    email: OWNER_EMAIL,
    password: PASSWORD,
  });
  if (login.body.status !== "TOTP_ENROLLMENT_REQUIRED")
    throw new Error(`unexpected login: ${JSON.stringify(login.body)}`);
  const start = await browser.post("/api/v1/auth/totp/enroll/start");
  const secret = start.body.secretBase32 as string;
  const confirm = await browser.post("/api/v1/auth/totp/enroll/confirm", {
    code: totpAt(secret, Date.now()),
  });
  if (confirm.status !== 200)
    throw new Error(`enrol failed: ${confirm.status} ${JSON.stringify(confirm.body)}`);
  return { browser, secret };
}

/** Creates an ACTIVE employee directly in the database (fast fixture) with the given grants. */
export async function createEmployee(
  prisma: PrismaClient,
  organizationId: string,
  opts: {
    email: string;
    name: string;
    departmentCode: string;
    grants?: PermissionGrant[];
    sensitive?: SensitivePermission[];
  },
): Promise<{ userId: string; employeeId: string; departmentId: string }> {
  const dept = await prisma.department.findUniqueOrThrow({
    where: { organizationId_code: { organizationId, code: opts.departmentCode } },
  });
  const user = await prisma.user.create({
    data: {
      organizationId,
      email: opts.email,
      status: "ACTIVE",
      passwordHash: await hashPassword(PASSWORD),
    },
  });
  const emp = await prisma.employee.create({
    data: { organizationId, userId: user.id, name: opts.name, primaryDepartmentId: dept.id },
  });
  await prisma.departmentMembership.create({
    data: { organizationId, employeeId: emp.id, departmentId: dept.id, isPrimary: true },
  });
  for (const g of opts.grants ?? []) {
    await prisma.employeePermission.create({
      data: {
        organizationId,
        employeeId: emp.id,
        module: g.module,
        action: g.action,
        scope: g.scope,
      },
    });
  }
  for (const s of opts.sensitive ?? []) {
    await prisma.employeeSensitivePermission.create({
      data: {
        organizationId,
        employeeId: emp.id,
        permission: s.replace("sensitive.", "") as never,
      },
    });
  }
  return { userId: user.id, employeeId: emp.id, departmentId: dept.id };
}

/**
 * Logs in an employee. If the server demands TOTP enrolment (admins, sensitive-data holders),
 * completes it through the real enrolment endpoints so the returned session is ACTIVE.
 */
export async function login(app: INestApplication, email: string): Promise<Browser> {
  const b = new Browser(app);
  const r = await b.post("/api/v1/auth/login", { email, password: PASSWORD });
  if (r.status !== 200)
    throw new Error(`login failed for ${email}: ${r.status} ${JSON.stringify(r.body)}`);
  if (r.body.status === "TOTP_ENROLLMENT_REQUIRED") {
    const start = await b.post("/api/v1/auth/totp/enroll/start");
    const c = await b.post("/api/v1/auth/totp/enroll/confirm", {
      code: totpAt(start.body.secretBase32, Date.now()),
    });
    if (c.status !== 200) throw new Error(`enrolment failed for ${email}: ${c.status}`);
  } else if (r.body.status !== "AUTHENTICATED") {
    throw new Error(`unexpected login state for ${email}: ${r.body.status}`);
  }
  return b;
}

export const g = (
  module: PermissionGrant["module"],
  action: PermissionGrant["action"],
  scope: PermissionGrant["scope"],
): PermissionGrant => ({ module, action, scope }) as PermissionGrant;
