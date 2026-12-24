/**
 * Phase 6 (reports) criteria from EMPLOYEE_ACCESS §11 on real records in PostgreSQL (ANL-001-BE, D-097):
 * - AC-16: S1 (reports.view at scope own) GET /employees/{S2}/performance → 404, identical to a missing id;
 *   S1's own performance → 200. The detailed figures, scopes and boundaries are in
 *   test/db/anl1-performance.db.spec.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activateAndLoginOwner,
  bootApp,
  createEmployee,
  g,
  login,
  seed,
} from "../db/support/fixtures";
import { newPrisma, resetDatabase } from "../db/support/db";
import { call } from "../db/support/crm3";
import type { INestApplication } from "@nestjs/common";
import type { PrismaClient } from "../../src/generated/prisma/client";
import type { Browser } from "../db/support/http";

const API = "/api/v1/employees";
const RANGE = "from=2026-11-01&to=2026-11-30";
const MISSING = "0193a9f2-6c1e-7b3a-9f00-00000000dead";

let app: INestApplication;
let prisma: PrismaClient;
let s1: Browser;
let s1Id: string;
let s2Id: string;

const problemOf = (body: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(body).filter(([k]) => k !== "correlationId" && k !== "instance"),
  );

beforeAll(async () => {
  await resetDatabase();
  prisma = newPrisma();
  app = await bootApp();
  const s = await seed(prisma);
  await activateAndLoginOwner(app, s);
  s1Id = (
    await createEmployee(prisma, s.organizationId, {
      email: "s1@phase6.test",
      name: "Phase Six One",
      departmentCode: "SALES",
      grants: [g("reports", "view", "own")],
    })
  ).employeeId;
  s2Id = (
    await createEmployee(prisma, s.organizationId, {
      email: "s2@phase6.test",
      name: "Phase Six Two",
      departmentCode: "SALES",
      grants: [g("reports", "view", "own")],
    })
  ).employeeId;
  s1 = await login(app, "s1@phase6.test");
}, 120_000);

afterAll(async () => {
  await app?.close();
  await prisma?.$disconnect();
});

describe("EMPLOYEE_ACCESS §11 — Phase 6 reports", () => {
  it("AC-16: S1 GET /employees/{S2}/performance → 404, identical to a missing id", async () => {
    const colleague = await call(s1, "get", `${API}/${s2Id}/performance?${RANGE}`);
    const missing = await call(s1, "get", `${API}/${MISSING}/performance?${RANGE}`);
    expect(colleague.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(problemOf(colleague.body)).toEqual(problemOf(missing.body));
  });

  it("AC-16: S1's own performance → 200", async () => {
    const own = await call(s1, "get", `${API}/${s1Id}/performance?${RANGE}`);
    expect(own.status).toBe(200);
    expect(own.body.employee.employeeId).toBe(s1Id);
    expect("revenuePaise" in own.body).toBe(false);
  });
});
