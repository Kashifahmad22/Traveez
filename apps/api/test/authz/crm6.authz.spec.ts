/**
 * CRM-6 (D-083) authorization on real records in PostgreSQL:
 * - AC-21: the dashboard CRM counts equal the totals of the lists they name, for the same caller.
 * - AC-22: the CSV exports are refused (bare 403) without their `.export` key; with it, a scope-own
 *   caller receives only the rows it can list, and never a row or id of the other organisation.
 */
import { dashboardSummarySchema, type PermissionGrant } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEmployee, g, login } from "../db/support/fixtures";
import type { Browser } from "../db/support/http";
import { buildWorld, type World } from "./support/world";

let w: World;
let OWN: Browser;
let EXP: Browser;
let NOEXP: Browser;

beforeAll(async () => {
  w = await buildWorld();
  const mk = (tag: string, grants: PermissionGrant[]) =>
    createEmployee(w.prisma, w.A.organizationId, {
      email: `crm6-${tag}@ghar-a.test`,
      name: `CRM6 ${tag}`,
      departmentCode: "SALES",
      grants,
    });
  await mk("own", [
    g("dashboard", "view", "all"),
    g("customers", "view", "own"),
    g("enquiries", "view", "own"),
    g("followups", "view", "own"),
  ]);
  await mk("exp", [
    g("customers", "view", "own"),
    g("customers", "export", "own"),
    g("enquiries", "view", "own"),
    g("enquiries", "export", "own"),
    g("dashboard", "view", "all"),
  ]);
  await mk("noexp", [g("customers", "view", "all"), g("enquiries", "view", "all")]);
  OWN = await login(w.app, "crm6-own@ghar-a.test");
  EXP = await login(w.app, "crm6-exp@ghar-a.test");
  NOEXP = await login(w.app, "crm6-noexp@ghar-a.test");
}, 180_000);
afterAll(async () => {
  await w.close();
});

async function total(b: Browser, path: string): Promise<number> {
  const res = await b.get(`/api/v1${path}`);
  expect(res.status, path).toBe(200);
  return res.body.total as number;
}

describe("AC-21: dashboard CRM counts equal the lists they name", () => {
  for (const [who, b] of [
    ["own-scope viewer", () => OWN],
    ["owner", () => w.ownerA],
  ] as const) {
    it(`${who}: leads, active and createdThisMonth equal the matching GET /enquiries totals`, async () => {
      const caller = b();
      const res = await caller.get("/api/v1/dashboard/summary");
      expect(res.status).toBe(200);
      const e = dashboardSummarySchema.parse(res.body).crm?.enquiries;
      expect(e).toBeDefined();
      if (e === undefined) throw new Error("the dashboard CRM enquiries section is missing");
      expect(e.leads).toBe(await total(caller, "/enquiries?stage=lead"));
      expect(e.active).toBe(await total(caller, "/enquiries?stage=active"));
      expect(e.createdThisMonth).toBe(
        await total(caller, `/enquiries?createdFrom=${e.monthStart}`),
      );
    });
  }
});

describe("AC-22: CSV exports need their .export key and are scoped", () => {
  it("refuses both exports with a bare 403 to a caller without .export", async () => {
    for (const path of ["/customers/export", "/enquiries/export"]) {
      const res = await NOEXP.get(`/api/v1${path}`);
      expect(res.status, path).toBe(403);
      expect(String(res.headers["content-type"] ?? "")).not.toMatch(/text\/csv/);
      expect(String(res.body)).not.toContain(w.A.customer);
    }
  });

  it("returns a CSV with the header only to a scope-own caller who owns none of the org's records", async () => {
    for (const [path, id] of [
      ["/customers/export", w.A.customer],
      ["/enquiries/export", w.A.enquiry],
    ] as const) {
      const res = await EXP.get(`/api/v1${path}`);
      expect(res.status, path).toBe(200);
      expect(String(res.headers["content-type"])).toMatch(/text\/csv/);
      const text = res.text;
      expect(text).not.toContain(id);
      expect(text).not.toContain(w.B.customer);
      expect(text).not.toContain(w.B.enquiry);
      const dataLines = text
        .replace(/^\uFEFF/, "")
        .split("\r\n")
        .filter((l) => l.length > 0);
      expect(dataLines).toHaveLength(1);
    }
  });

  it("the owner's export contains the owner's record and no record of the other organisation", async () => {
    const res = await w.ownerA.get("/api/v1/customers/export");
    expect(res.status).toBe(200);
    const text = res.text;
    expect(text).toContain(w.A.customer);
    expect(text).not.toContain(w.B.customer);
  });
});
