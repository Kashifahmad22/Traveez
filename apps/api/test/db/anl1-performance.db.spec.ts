/**
 * ANL-001-BE employee performance (D-097, EMPLOYEE_ACCESS §7, AC-16) on real PostgreSQL. A small world with
 * hand-built records, so every figure has an exact expected value:
 * - the figures per employee (enquiries by owner and creation date, follow-ups by completer and assignee,
 *   quotations and bookings by owner, revenue);
 * - revenue present only with sensitive.financial_reports (owner always), absent otherwise, never null;
 * - the scope matrix (own, department, all) on the list and the single route, and the identical 404;
 * - 403 without reports.view, 400 on bad or extra query keys and a 367-day range, 422 above 500 rows;
 * - the IST boundaries of the period (23:30 IST on `to` counts, 00:10 IST the next day does not).
 */
import { randomUUID } from "node:crypto";
import type { INestApplication } from "@nestjs/common";
import {
  type EmployeePerformanceList,
  PERFORMANCE_FINANCIAL_KEY,
  PERFORMANCE_MAX_ROWS,
  type PermissionGrant,
  type SensitivePermission,
} from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { istDateOf, istDayStart } from "../../src/tasks/task-due";
import {
  activateAndLoginOwner,
  bootApp,
  createEmployee,
  g,
  login,
  OWNER_EMAIL,
  seed,
} from "./support/fixtures";
import { DATABASE_URL, newPrisma, resetDatabase } from "./support/db";
import { call } from "./support/crm3";
import type { Browser } from "./support/http";
import { runSeed } from "../../src/db/seed";
import type { PrismaClient } from "../../src/generated/prisma/client";

const API = "/api/v1/employees";
const REPORT = "/api/v1/reports/employee-performance";
const FROM = "2026-11-01";
const TO = "2026-11-30";
const SENSITIVE = "sensitive.financial_reports" as const;
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

/** An instant from an IST wall-clock string, e.g. "2026-11-30T23:30:00". */
const ist = (wall: string): Date => new Date(`${wall}+05:30`);

let app: INestApplication;
let prisma: PrismaClient;
let orgId: string;
let owner: Browser;
let ownerEmployeeId: string;
let customerId: string;
let orgBEmployeeId: string;
let seq = 0;

interface Person {
  employeeId: string;
  name: string;
  browser: Browser;
}
const people = new Map<string, Person>();
const P = (key: string): Person => {
  const found = people.get(key);
  if (!found) throw new Error(`no person ${key}`);
  return found;
};
const DEPT = new Map<string, string>();
const deptId = (code: string): string => {
  const found = DEPT.get(code);
  if (!found) throw new Error(`no department ${code}`);
  return found;
};

async function person(
  key: string,
  name: string,
  departmentCode: string,
  grants: PermissionGrant[],
  sensitive: SensitivePermission[] = [],
): Promise<void> {
  const e = await createEmployee(prisma, orgId, {
    email: `${key.toLowerCase()}@anl.test`,
    name,
    departmentCode,
    grants,
    ...(sensitive.length > 0 ? { sensitive } : {}),
  });
  people.set(key, {
    employeeId: e.employeeId,
    name,
    browser: await login(app, `${key.toLowerCase()}@anl.test`),
  });
}

async function enquiry(
  ownerKey: string,
  createdKey: string,
  createdAt: Date,
  status: "NEW" | "QUALIFIED" | "WON" | "LOST",
): Promise<string> {
  const e = await prisma.enquiry.create({
    data: {
      organizationId: orgId,
      customerId,
      adults: 2,
      status,
      lostReason: status === "LOST" ? "PRICE" : null,
      ownerId: P(ownerKey).employeeId,
      createdById: P(createdKey).employeeId,
      createdAt,
    },
  });
  return e.id;
}

async function task(
  assigneeKey: string,
  opts: {
    dueAt?: Date | null;
    done?: { byKey: string; at: Date };
    cancelled?: boolean;
    type?: "GENERAL" | "FOLLOW_UP";
  } = {},
): Promise<void> {
  const created = await prisma.task.create({
    data: {
      organizationId: orgId,
      type: opts.type ?? "GENERAL",
      customerId,
      title: `ANL task ${++seq}`,
      dueAt: opts.dueAt ?? null,
      assigneeId: P(assigneeKey).employeeId,
      createdById: ownerEmployeeId,
    },
  });
  if (opts.done) {
    await prisma.task.update({
      where: { id: created.id },
      data: {
        status: "DONE",
        outcome: "Called the traveller",
        completedAt: opts.done.at,
        completedById: P(opts.done.byKey).employeeId,
      },
    });
  }
  if (opts.cancelled) {
    await prisma.task.update({
      where: { id: created.id },
      data: {
        status: "CANCELLED",
        cancelledAt: new Date(),
        cancelledById: ownerEmployeeId,
        cancelReason: "ANL test",
      },
    });
  }
}

/** A quotation of `ownerKey` on `enquiryId`, optionally converted into a booking of the given state. */
async function quotation(
  ownerKey: string,
  enquiryId: string,
  createdAt: Date,
  booking?: {
    status: "PENDING_CONFIRMATION" | "CONFIRMED" | "CANCELLED";
    totalPaise: bigint;
    at: Date;
  },
): Promise<void> {
  const n = ++seq;
  const ownerId = P(ownerKey).employeeId;
  const options = await prisma.itinerary.count({ where: { enquiryId } });
  const itinerary = await prisma.itinerary.create({
    data: {
      organizationId: orgId,
      enquiryId,
      optionNo: options + 1,
      title: `ANL option ${n}`,
      nights: 2,
      adults: 2,
      ownerId,
      createdById: ownerId,
    },
  });
  const quo = await prisma.quotation.create({
    data: {
      organizationId: orgId,
      enquiryId,
      itineraryId: itinerary.id,
      customerId,
      number: `Q-2026-${1000 + n}`,
      ownerId,
      createdById: ownerId,
      createdAt,
    },
  });
  if (!booking) return;
  const version = await prisma.quotationVersion.create({
    data: {
      organizationId: orgId,
      quotationId: quo.id,
      versionNo: 1,
      state: "APPROVED",
      quoteDate: new Date("2026-11-01"),
      engineResult: {},
      itinerarySnapshot: {},
      finalizedAt: booking.at,
      finalizedById: ownerId,
      decidedAt: booking.at,
      decidedById: ownerId,
      createdById: ownerId,
    },
  });
  await prisma.booking.create({
    data: {
      organizationId: orgId,
      number: `B-2026-${1000 + n}`,
      customerId,
      enquiryId,
      quotationId: quo.id,
      quotationVersionId: version.id,
      ownerId,
      createdById: ownerId,
      adults: 2,
      children: 0,
      infants: 0,
      totalPaise: booking.totalPaise,
      acceptedView: {},
      acceptedAt: booking.at,
      acceptanceChannel: "WHATSAPP",
      acceptanceRecordedById: ownerId,
      acceptanceRecordedAt: booking.at,
      status: booking.status,
      cancellationReason: booking.status === "CANCELLED" ? "ANL test" : null,
      createdAt: booking.at,
    },
  });
}

async function get(b: Browser, url: string) {
  return call(b, "get", url);
}

const problemOf = (body: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(body).filter(([k]) => k !== "correlationId" && k !== "instance"),
  );

const EXPECTED_ASOF = () => istDateOf(new Date());

/** Every key of a JSON value, nested. */
function keysDeep(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) for (const x of v) keysDeep(x, out);
  else if (v !== null && typeof v === "object")
    for (const [k, x] of Object.entries(v)) {
      out.push(k);
      keysDeep(x, out);
    }
  return out;
}

beforeAll(async () => {
  await resetDatabase();
  prisma = newPrisma();
  app = await bootApp();
  const s = await seed(prisma);
  orgId = s.organizationId;
  owner = (await activateAndLoginOwner(app, s)).browser;
  ownerEmployeeId = (
    await prisma.employee.findFirstOrThrow({
      where: { organizationId: orgId, user: { email: OWNER_EMAIL } },
      select: { id: true },
    })
  ).id;
  const depts = await prisma.department.findMany({
    where: { organizationId: orgId },
    select: { id: true, code: true },
  });
  for (const d of depts) DEPT.set(d.code, d.id);

  // S1: own scope, and the financial revenue key. S2: no reports.view (a colleague in SALES).
  // MGR: department scope in SALES. H1: another department. ALL: every employee, no revenue key.
  await person("S1", "Asha Sales", "SALES", [g("reports", "view", "own")], [SENSITIVE]);
  await person("S2", "Bhavna Sales", "SALES", [g("enquiries", "view", "all")]);
  await person("MGR", "Dev Manager", "SALES", [g("reports", "view", "department")]);
  await person("H1", "Esha Hotels", "HOTELS", []);
  await person("ALL", "Farid Analyst", "ADMIN", [g("reports", "view", "all")]);

  // A second organisation with one employee (foreign-organisation id on the single route).
  const b = await runSeed(prisma, {
    DATABASE_URL,
    APP_ORIGIN: "http://localhost:5173",
    SEED_ORG_LEGAL_NAME: "ANL org B (test)",
    SEED_ORG_TRADE_NAME: "ANL org B",
    SEED_OWNER_EMAIL: "owner-b@anl-b.test",
    SEED_OWNER_NAME: "Owner B",
    SEED_BUSINESS_STRUCTURE: "SOLE_PROPRIETORSHIP",
  });
  const outsider = await createEmployee(prisma, b.organizationId, {
    email: "outsider@anl-b.test",
    name: "Outsider",
    departmentCode: "SALES",
  });
  orgBEmployeeId = outsider.employeeId;

  const cust = await prisma.customer.create({
    data: {
      organizationId: orgId,
      type: "INDIVIDUAL",
      displayName: "ANL customer",
      ownerId: P("S1").employeeId,
      createdById: P("S1").employeeId,
    },
  });
  customerId = cust.id;

  // ---- Enquiries (attributed to the current owner; created in the period or not) ----
  await enquiry("S1", "S1", ist("2026-11-01T00:10:00"), "NEW"); // in: start of the period
  const e1 = await enquiry("S1", "S1", ist("2026-11-05T10:00:00"), "WON");
  await enquiry("S1", "S1", ist("2026-11-10T10:00:00"), "LOST");
  await enquiry("S1", "S1", ist("2026-11-12T10:00:00"), "NEW");
  await enquiry("S1", "S1", ist("2026-11-30T23:30:00"), "QUALIFIED"); // in: 23:30 IST on `to`
  await enquiry("S1", "S2", ist("2026-11-08T10:00:00"), "NEW"); // owned by S1, created by S2: S1's
  await enquiry("S1", "S1", ist("2026-12-01T00:10:00"), "NEW"); // out: 00:10 IST the day after
  await enquiry("S1", "S1", ist("2026-10-31T23:50:00"), "NEW"); // out: 23:50 IST the day before
  await enquiry("S1", "S1", ist("2026-10-20T10:00:00"), "WON"); // out: earlier
  const e7 = await enquiry("S2", "S2", ist("2026-11-03T10:00:00"), "WON");
  await enquiry("S2", "S2", ist("2026-11-04T10:00:00"), "WON");
  await enquiry("S2", "S2", ist("2026-11-20T10:00:00"), "LOST");
  await enquiry("MGR", "MGR", ist("2026-11-15T10:00:00"), "NEW");
  await enquiry("H1", "H1", ist("2026-11-15T10:00:00"), "WON");

  // ---- Follow-ups ----
  await task("S1", { done: { byKey: "S1", at: ist("2026-11-15T12:00:00") } });
  await task("S1", {
    type: "FOLLOW_UP",
    done: { byKey: "S1", at: ist("2026-11-28T09:00:00") },
  });
  await task("S1", { done: { byKey: "S1", at: ist("2026-10-15T12:00:00") } }); // out
  await task("S1", { done: { byKey: "S2", at: ist("2026-11-16T12:00:00") } }); // completed by S2
  await task("S1", {
    dueAt: new Date(istDayStart(EXPECTED_ASOF()).getTime() - 2 * DAY + 12 * HOUR),
  });
  await task("S1", { dueAt: new Date(istDayStart(EXPECTED_ASOF()).getTime() + 3 * DAY) });
  await task("S1", {
    dueAt: new Date(istDayStart(EXPECTED_ASOF()).getTime() - 2 * DAY + 12 * HOUR),
    cancelled: true,
  });
  await task("S2", {
    dueAt: new Date(istDayStart(EXPECTED_ASOF()).getTime() - 2 * DAY + 12 * HOUR),
  });
  await task("MGR", { dueAt: null });

  // ---- Quotations and bookings (owned by the quotation's owner) ----
  await quotation("S1", e1, ist("2026-11-06T10:00:00"), {
    status: "PENDING_CONFIRMATION",
    totalPaise: 100000n,
    at: ist("2026-11-06T11:00:00"),
  });
  await quotation("S1", e1, ist("2026-11-07T10:00:00"));
  await quotation("S1", e1, ist("2026-11-08T10:00:00"), {
    status: "CANCELLED",
    totalPaise: 50000n,
    at: ist("2026-11-08T11:00:00"),
  });
  await quotation("S1", e1, ist("2026-10-01T10:00:00"), {
    status: "CONFIRMED",
    totalPaise: 999999n,
    at: ist("2026-10-01T11:00:00"),
  });
  await quotation("S1", e1, ist("2026-11-25T10:00:00"), {
    status: "CONFIRMED",
    totalPaise: 25050n,
    at: ist("2026-11-25T11:00:00"),
  });
  await quotation("S2", e7, ist("2026-11-09T10:00:00"));
  await quotation("S2", e7, ist("2026-11-10T10:00:00"), {
    status: "CONFIRMED",
    totalPaise: 40000n,
    at: ist("2026-11-10T11:00:00"),
  });
}, 300_000);

afterAll(async () => {
  await app?.close();
  await prisma?.$disconnect();
});

describe("ANL-001 figures on hand-built records", () => {
  it("S1 (own scope, financial key): every figure equals the hand count", async () => {
    const res = await get(
      P("S1").browser,
      `${API}/${P("S1").employeeId}/performance?from=${FROM}&to=${TO}`,
    );
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      employee: { employeeId: P("S1").employeeId, name: "Asha Sales" },
      from: FROM,
      to: TO,
      asOf: EXPECTED_ASOF(),
      // 6 created in the period (incl. 23:30 IST on 30 Nov and 00:10 IST on 1 Nov, and the one S2 created),
      // 1 won, 1 lost, 4 open: 1 / 6 = 1666.67 bps, rounded to 1667.
      enquiries: { created: 6, open: 4, won: 1, lost: 1 },
      conversionBps: 1667,
      // Done by S1 in the period: 2 (the October one and the one S2 completed do not count).
      // Assigned to S1, OPEN and due before today: 1 (the future and the cancelled one do not).
      followUps: { completed: 2, overdueOpen: 1 },
      // Created in the period: 4 (1, 7, 8, 25 Nov); converted (have a booking): 3.
      quotations: { created: 4, converted: 3 },
      // Created in the period: 3 (6, 8, 25 Nov); cancelled: 1.
      bookings: { created: 3, cancelled: 1 },
      revenuePaise: "125050",
    });
  });

  it("S2 (owner view): created 3, won 2, lost 1, conversion 6667 (2 / 3 rounded half up)", async () => {
    const row = await get(owner, `${API}/${P("S2").employeeId}/performance?from=${FROM}&to=${TO}`);
    expect(row.status).toBe(200);
    expect(row.body.enquiries).toEqual({ created: 3, open: 0, won: 2, lost: 1 });
    expect(row.body.conversionBps).toBe(6667);
    expect(row.body.followUps).toEqual({ completed: 1, overdueOpen: 1 });
    expect(row.body.quotations).toEqual({ created: 2, converted: 1 });
    expect(row.body.bookings).toEqual({ created: 1, cancelled: 0 });
    expect(row.body.revenuePaise).toBe("40000");
  });

  it("an employee with no figures: zeros, conversion null (not 0), revenue 0 for the owner", async () => {
    const row = await get(owner, `${API}/${P("ALL").employeeId}/performance?from=${FROM}&to=${TO}`);
    expect(row.status).toBe(200);
    expect(row.body.enquiries).toEqual({ created: 0, open: 0, won: 0, lost: 0 });
    expect(row.body.conversionBps).toBeNull();
    expect(row.body.revenuePaise).toBe("0");
  });

  it("the MGR figures: one open enquiry, no conversion, a zero revenue for the owner", async () => {
    const row = await get(owner, `${API}/${P("MGR").employeeId}/performance?from=${FROM}&to=${TO}`);
    expect(row.body.enquiries).toEqual({ created: 1, open: 1, won: 0, lost: 0 });
    expect(row.body.conversionBps).toBe(0);
    expect(row.body.revenuePaise).toBe("0");
  });

  it("revenue equals the sum of the non-cancelled booking totals created in the period", async () => {
    const agg = await prisma.booking.aggregate({
      where: {
        organizationId: orgId,
        ownerId: P("S1").employeeId,
        status: { not: "CANCELLED" },
        createdAt: { gte: ist("2026-11-01T00:00:00"), lt: ist("2026-12-01T00:00:00") },
      },
      _sum: { totalPaise: true },
    });
    expect(agg._sum.totalPaise?.toString()).toBe("125050");
    const row = await get(owner, `${API}/${P("S1").employeeId}/performance?from=${FROM}&to=${TO}`);
    expect(row.body.revenuePaise).toBe(agg._sum.totalPaise?.toString());
  });
});

describe("ANL-001 revenue by key", () => {
  it("is present for S1 (sensitive.financial_reports) and the owner, absent for everyone else", async () => {
    const list = await get(owner, `${REPORT}?from=${FROM}&to=${TO}`);
    expect(list.status).toBe(200);
    const items = (list.body as EmployeePerformanceList).items;
    expect(items.length).toBeGreaterThan(0);
    for (const it2 of items) expect(it2).toHaveProperty("revenuePaise");

    const s1 = await get(P("S1").browser, `${REPORT}?from=${FROM}&to=${TO}`);
    expect(s1.status).toBe(200);
    expect(s1.body.items[0].revenuePaise).toBe("125050");

    const mgr = await get(P("MGR").browser, `${REPORT}?from=${FROM}&to=${TO}`);
    expect(mgr.status).toBe(200);
    for (const row of mgr.body.items) expect("revenuePaise" in row).toBe(false);

    const all = await get(P("ALL").browser, `${REPORT}?from=${FROM}&to=${TO}`);
    for (const row of all.body.items) {
      expect("revenuePaise" in row).toBe(false);
      expect(row.revenuePaise).toBeUndefined();
    }

    const single = await get(
      P("MGR").browser,
      `${API}/${P("S1").employeeId}/performance?from=${FROM}&to=${TO}`,
    );
    expect(single.status).toBe(200);
    expect("revenuePaise" in single.body).toBe(false);
  });

  it("no financial-looking key appears in a response without the key", async () => {
    const mgr = await get(P("MGR").browser, `${REPORT}?from=${FROM}&to=${TO}`);
    const keys = keysDeep(mgr.body);
    expect(keys.some((k) => /revenuePaise/.test(k))).toBe(false);
    for (const k of keys) expect(PERFORMANCE_FINANCIAL_KEY.test(k), k).toBe(false);
  });
});

describe("ANL-001 scope matrix (EMPLOYEE_ACCESS §7, AC-16)", () => {
  it("own scope: the list holds only the caller", async () => {
    const res = await get(P("S1").browser, `${REPORT}?from=${FROM}&to=${TO}`);
    expect(res.status).toBe(200);
    expect(
      res.body.items.map((r: { employee: { employeeId: string } }) => r.employee.employeeId),
    ).toEqual([P("S1").employeeId]);
  });

  it("own scope: a colleague's single route is a 404 identical to a missing id (AC-16)", async () => {
    const colleague = await get(
      P("S1").browser,
      `${API}/${P("S2").employeeId}/performance?from=${FROM}&to=${TO}`,
    );
    const missing = await get(
      P("S1").browser,
      `${API}/0193a9f2-6c1e-7b3a-9f00-00000000dead/performance?from=${FROM}&to=${TO}`,
    );
    const malformed = await get(
      P("S1").browser,
      `${API}/not-a-uuid/performance?from=${FROM}&to=${TO}`,
    );
    const foreign = await get(
      P("S1").browser,
      `${API}/${orgBEmployeeId}/performance?from=${FROM}&to=${TO}`,
    );
    expect(colleague.status).toBe(404);
    expect(problemOf(colleague.body)).toEqual(problemOf(missing.body));
    expect(problemOf(malformed.body)).toEqual(problemOf(missing.body));
    expect(problemOf(foreign.body)).toEqual(problemOf(missing.body));
  });

  it("department scope: the list holds the department's employees (self included), no other", async () => {
    const sales = await prisma.employee.findMany({
      where: { organizationId: orgId, primaryDepartmentId: deptId("SALES") },
      select: { id: true },
    });
    const res = await get(P("MGR").browser, `${REPORT}?from=${FROM}&to=${TO}`);
    expect(res.status).toBe(200);
    const ids = res.body.items.map(
      (r: { employee: { employeeId: string } }) => r.employee.employeeId,
    );
    expect(ids.sort()).toEqual(sales.map((e) => e.id).sort());
    expect(ids).toContain(P("S1").employeeId);
    expect(ids).toContain(P("MGR").employeeId);
    expect(ids).not.toContain(P("H1").employeeId);
  });

  it("department scope: a colleague single route is served, another department is a 404", async () => {
    const colleague = await get(
      P("MGR").browser,
      `${API}/${P("S1").employeeId}/performance?from=${FROM}&to=${TO}`,
    );
    expect(colleague.status).toBe(200);
    const other = await get(
      P("MGR").browser,
      `${API}/${P("H1").employeeId}/performance?from=${FROM}&to=${TO}`,
    );
    const missing = await get(
      P("MGR").browser,
      `${API}/0193a9f2-6c1e-7b3a-9f00-00000000dead/performance?from=${FROM}&to=${TO}`,
    );
    expect(other.status).toBe(404);
    expect(problemOf(other.body)).toEqual(problemOf(missing.body));
  });

  it("all scope and the owner: every employee of the organisation, by name then id", async () => {
    const all = await prisma.employee.findMany({
      where: { organizationId: orgId },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: { id: true },
    });
    for (const b of [P("ALL").browser, owner]) {
      const res = await get(b, `${REPORT}?from=${FROM}&to=${TO}`);
      expect(res.status).toBe(200);
      const ids = res.body.items.map(
        (r: { employee: { employeeId: string } }) => r.employee.employeeId,
      );
      expect(ids).toEqual(all.map((e) => e.id));
      expect(res.body.asOf).toBe(EXPECTED_ASOF());
    }
    const h1 = await get(owner, `${API}/${P("H1").employeeId}/performance?from=${FROM}&to=${TO}`);
    expect(h1.status).toBe(200);
    expect(h1.body.enquiries).toEqual({ created: 1, open: 0, won: 1, lost: 0 });
    expect(h1.body.conversionBps).toBe(10000);
  });

  it("the all-scope analyst can read any single employee without the financial key", async () => {
    const res = await get(
      P("ALL").browser,
      `${API}/${P("S2").employeeId}/performance?from=${FROM}&to=${TO}`,
    );
    expect(res.status).toBe(200);
    expect(res.body.enquiries.created).toBe(3);
    expect("revenuePaise" in res.body).toBe(false);
  });

  it("the same employee reads the same figures whatever the audience (owner and S1)", async () => {
    const own = await get(
      P("S1").browser,
      `${API}/${P("S1").employeeId}/performance?from=${FROM}&to=${TO}`,
    );
    const ownerRow = await get(
      owner,
      `${API}/${P("S1").employeeId}/performance?from=${FROM}&to=${TO}`,
    );
    expect(own.body).toEqual(ownerRow.body);
  });
});

describe("ANL-001 refusals and validation", () => {
  it("403 without reports.view on the list and the single route (the guard decides first)", async () => {
    const list = await get(P("S2").browser, `${REPORT}?from=${FROM}&to=${TO}`);
    expect(list.status).toBe(403);
    expect(list.body.requiredPermission).toBe("reports.view");
    const single = await get(
      P("S2").browser,
      `${API}/${P("S1").employeeId}/performance?from=${FROM}&to=${TO}`,
    );
    expect(single.status).toBe(403);
  });

  it("400 on a missing or extra query key, an inverted range, a bad date and a 367-day range", async () => {
    const cases = [
      `${REPORT}?from=${FROM}`,
      `${REPORT}?from=${FROM}&to=${TO}&employeeId=${P("S1").employeeId}`,
      `${REPORT}?from=${FROM}&to=${TO}&audience=COSTING`,
      `${REPORT}?from=${TO}&to=${FROM}`,
      `${REPORT}?from=2026-02-30&to=2026-03-01`,
      `${REPORT}?from=2026-01-01&to=2027-01-02`,
      `${API}/${P("S1").employeeId}/performance?from=${FROM}&to=${TO}&x=1`,
      `${API}/${P("S1").employeeId}/performance?from=2026-01-01&to=2027-01-02`,
    ];
    for (const url of cases) {
      const res = await get(owner, url);
      expect(res.status, url).toBe(400);
      expect(res.body.code, url).toBe("VALIDATION_FAILED");
    }
  });

  it("a 366-day range (inclusive) is accepted", async () => {
    const res = await get(owner, `${REPORT}?from=2026-01-01&to=2027-01-01`);
    expect(res.status).toBe(200);
  });
});

describe("ANL-001 IST period boundaries", () => {
  it("23:30 IST on `to` counts; 00:10 IST the next day does not; 00:10 IST on the first day counts", async () => {
    const base = await get(
      P("S1").browser,
      `${API}/${P("S1").employeeId}/performance?from=${FROM}&to=${TO}`,
    );
    expect(base.body.enquiries.created).toBe(6);
    // Moving `to` one day later adds exactly the 00:10 IST enquiry of 1 December.
    const nextDay = await get(
      P("S1").browser,
      `${API}/${P("S1").employeeId}/performance?from=${FROM}&to=2026-12-01`,
    );
    expect(nextDay.body.enquiries.created).toBe(7);
    // Starting one day later drops the 00:10 IST enquiry of 1 November.
    const later = await get(
      P("S1").browser,
      `${API}/${P("S1").employeeId}/performance?from=2026-11-02&to=${TO}`,
    );
    expect(later.body.enquiries.created).toBe(5);
  });
});

describe("ANL-001 list size limit", () => {
  it("422 report_too_large above PERFORMANCE_MAX_ROWS (the list is refused, not truncated)", async () => {
    const hash = (
      await prisma.user.findFirstOrThrow({
        where: { organizationId: orgId },
        select: { passwordHash: true },
      })
    ).passwordHash;
    const extra = PERFORMANCE_MAX_ROWS + 1;
    const userIds = Array.from({ length: extra }, () => randomUUID());
    await prisma.user.createMany({
      data: userIds.map((id, i) => ({
        id,
        organizationId: orgId,
        email: `bulk${i}@anl.test`,
        status: "ACTIVE",
        passwordHash: hash,
      })),
    });
    await prisma.employee.createMany({
      data: userIds.map((userId, i) => ({
        id: randomUUID(),
        organizationId: orgId,
        userId,
        name: `Bulk ${String(i).padStart(4, "0")}`,
        primaryDepartmentId: deptId("SALES"),
      })),
    });
    const res = await get(owner, `${REPORT}?from=${FROM}&to=${TO}`);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("BUSINESS_RULE_VIOLATION");
    expect(res.body.fieldErrors[0].code).toBe("report_too_large");
    // The single route still answers for one employee.
    const single = await get(
      owner,
      `${API}/${P("S1").employeeId}/performance?from=${FROM}&to=${TO}`,
    );
    expect(single.status).toBe(200);
  });
});
