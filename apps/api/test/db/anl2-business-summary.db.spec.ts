/**
 * ANL-002-BE business summary (D-098, EMPLOYEE_ACCESS §7–§8) on real PostgreSQL. Hand-built records with explicit
 * dates, so every figure has an exact expected value:
 * - counts by department (enquiries and conversion, quotations, bookings, cancelled bookings), archived departments
 *   only with records, no-department row last;
 * - money (booked, collected, receivable) only with sensitive.financial_reports, absent otherwise, never null;
 * - collected equals the receipts register total for the same period (receipts, refunds, reversals; TCS excluded;
 *   a negative period);
 * - receivable as of today across bookings created before and after the period;
 * - the reach matrix (all, department, own → 403, no reports.view → 403), the total row, 400 on bad queries,
 *   and the IST boundaries (23:30 IST counts, 00:10 IST the next day does not).
 */
import { randomUUID } from "node:crypto";
import type { INestApplication } from "@nestjs/common";
import {
  BUSINESS_SUMMARY_MONEY_KEY,
  type BusinessSummary,
  type BusinessSummaryRow,
  businessSummarySchema,
  FINANCE_EXPORT_COLUMNS,
  type PermissionGrant,
  type SensitivePermission,
} from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { istDateOf } from "../../src/tasks/task-due";
import {
  activateAndLoginOwner,
  bootApp,
  createEmployee,
  g,
  login,
  OWNER_EMAIL,
  seed,
} from "./support/fixtures";
import { newPrisma, resetDatabase } from "./support/db";
import { call } from "./support/crm3";
import type { Browser } from "./support/http";
import type { PrismaClient } from "../../src/generated/prisma/client";

const SUMMARY = "/api/v1/reports/business-summary";
const REGISTER = "/api/v1/finance/exports/receipts-register";
const FROM = "2026-11-01";
const TO = "2026-11-30";
const MONEY = "sensitive.financial_reports" as const;
const ist = (wall: string): Date => new Date(`${wall}+05:30`);
const day = (d: string): Date => new Date(`${d}T00:00:00.000Z`);

let app: INestApplication;
let prisma: PrismaClient;
let orgId: string;
let owner: Browser;
let ownerEmployeeId: string;
let customerId: string;
let seq = 0;
let receiptSeq = 0;

const people = new Map<string, { employeeId: string; browser: Browser }>();
const P = (key: string): { employeeId: string; browser: Browser } => {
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
    email: `${key.toLowerCase()}@anl2.test`,
    name,
    departmentCode,
    grants,
    ...(sensitive.length > 0 ? { sensitive } : {}),
  });
  people.set(key, {
    employeeId: e.employeeId,
    browser: await login(app, `${key.toLowerCase()}@anl2.test`),
  });
}

/** A hidden enquiry, created outside every period used here, to hang a quotation and booking on. */
async function hiddenEnquiry(dept: string | null): Promise<string> {
  const e = await prisma.enquiry.create({
    data: {
      organizationId: orgId,
      customerId,
      adults: 2,
      ownerId: ownerEmployeeId,
      createdById: ownerEmployeeId,
      departmentId: dept === null ? null : deptId(dept),
      createdAt: day("2025-06-01"),
    },
  });
  return e.id;
}

/** A standalone quotation created at `createdAt` (counted in the quotations of that period). */
async function quotationAt(dept: string | null, createdAt: Date): Promise<void> {
  const n = ++seq;
  const enquiryId = await hiddenEnquiry(dept);
  const itinerary = await prisma.itinerary.create({
    data: {
      organizationId: orgId,
      enquiryId,
      optionNo: 1,
      title: `ANL2 option ${n}`,
      nights: 2,
      adults: 2,
      ownerId: ownerEmployeeId,
      createdById: ownerEmployeeId,
    },
  });
  await prisma.quotation.create({
    data: {
      organizationId: orgId,
      enquiryId,
      itineraryId: itinerary.id,
      customerId,
      number: `Q-2026-${5000 + n}`,
      ownerId: ownerEmployeeId,
      createdById: ownerEmployeeId,
      departmentId: dept === null ? null : deptId(dept),
      createdAt,
    },
  });
}

/** An enquiry of `dept` created at `createdAt` with the given status. */
async function enquiryAt(
  dept: string | null,
  createdAt: Date,
  status: "NEW" | "WON" | "LOST",
): Promise<void> {
  await prisma.enquiry.create({
    data: {
      organizationId: orgId,
      customerId,
      adults: 2,
      status,
      lostReason: status === "LOST" ? "PRICE" : null,
      ownerId: ownerEmployeeId,
      createdById: ownerEmployeeId,
      departmentId: dept === null ? null : deptId(dept),
      createdAt,
    },
  });
}

/** A booking of `dept` created at `createdAt`, with its own (hidden) quotation and approved version. */
async function bookingAt(o: {
  key: string;
  dept: string | null;
  createdAt: Date;
  status: "PENDING_CONFIRMATION" | "CONFIRMED" | "CANCELLED";
  totalPaise: bigint;
}): Promise<string> {
  const n = ++seq;
  const enquiryId = await hiddenEnquiry(o.dept);
  const itinerary = await prisma.itinerary.create({
    data: {
      organizationId: orgId,
      enquiryId,
      optionNo: 1,
      title: `ANL2 booking option ${n}`,
      nights: 2,
      adults: 2,
      ownerId: ownerEmployeeId,
      createdById: ownerEmployeeId,
    },
  });
  const quo = await prisma.quotation.create({
    data: {
      organizationId: orgId,
      enquiryId,
      itineraryId: itinerary.id,
      customerId,
      number: `Q-2026-${5000 + n}`,
      ownerId: ownerEmployeeId,
      createdById: ownerEmployeeId,
      departmentId: o.dept === null ? null : deptId(o.dept),
      createdAt: day("2025-06-01"),
    },
  });
  const version = await prisma.quotationVersion.create({
    data: {
      organizationId: orgId,
      quotationId: quo.id,
      versionNo: 1,
      state: "APPROVED",
      quoteDate: day("2025-06-01"),
      engineResult: {},
      itinerarySnapshot: {},
      finalizedAt: o.createdAt,
      finalizedById: ownerEmployeeId,
      decidedAt: o.createdAt,
      decidedById: ownerEmployeeId,
      createdById: ownerEmployeeId,
    },
  });
  const booking = await prisma.booking.create({
    data: {
      organizationId: orgId,
      number: `B-2026-${5000 + n}`,
      customerId,
      enquiryId,
      quotationId: quo.id,
      quotationVersionId: version.id,
      ownerId: ownerEmployeeId,
      createdById: ownerEmployeeId,
      departmentId: o.dept === null ? null : deptId(o.dept),
      adults: 2,
      children: 0,
      infants: 0,
      totalPaise: o.totalPaise,
      acceptedView: {},
      acceptedAt: o.createdAt,
      acceptanceChannel: "WHATSAPP",
      acceptanceRecordedById: ownerEmployeeId,
      acceptanceRecordedAt: o.createdAt,
      status: o.status,
      cancellationReason: o.status === "CANCELLED" ? "ANL2 test" : null,
      createdAt: o.createdAt,
    },
  });
  bookings.set(o.key, booking.id);
  return booking.id;
}
const bookings = new Map<string, string>();
const payments = new Map<string, { id: string; bookingId: string }>();

/** A RECEIVED payment received on `receivedOn` (a calendar day). TCS is frozen on it when `tcs` is given. */
async function receipt(
  key: string,
  bookingKey: string,
  amountPaise: bigint,
  receivedOn: string,
  tcs = false,
): Promise<void> {
  const bookingId = bookings.get(bookingKey);
  if (!bookingId) throw new Error(`no booking ${bookingKey}`);
  const b = await prisma.booking.findUniqueOrThrow({
    where: { id: bookingId },
    select: { customerId: true },
  });
  const p = await prisma.customerPayment.create({
    data: {
      organizationId: orgId,
      bookingId,
      customerId: b.customerId,
      idempotencyKey: randomUUID(),
      status: "RECEIVED",
      amountPaise,
      method: "CASH",
      paidOn: day(receivedOn),
      receivedOn: day(receivedOn),
      recordedById: ownerEmployeeId,
      confirmedById: ownerEmployeeId,
      confirmedAt: day(receivedOn),
      receiptNumber: `R-2026-${String(1000 + ++receiptSeq).padStart(4, "0")}`,
      receiptSnapshot: {},
      ...(tcs
        ? {
            tcsStatus: "COLLECTED" as const,
            tcsRuleCode: "ANL2-TCS",
            tcsRateBps: 500,
            tcsBasePaise: amountPaise,
            tcsPaise: (amountPaise * 500n) / 10000n,
            tcsEstimate: false,
          }
        : {}),
    },
  });
  payments.set(key, { id: p.id, bookingId });
}

async function refund(key: string, paymentKey: string, amountPaise: bigint, returnedOn: string) {
  const p = payments.get(paymentKey);
  if (!p) throw new Error(`no payment ${paymentKey}`);
  await prisma.customerPaymentReturn.create({
    data: {
      organizationId: orgId,
      paymentId: p.id,
      bookingId: p.bookingId,
      idempotencyKey: randomUUID(),
      kind: "REFUND",
      amountPaise,
      method: "CASH",
      returnedOn: day(returnedOn),
      reason: `ANL2 refund ${key}`,
      recordedById: ownerEmployeeId,
    },
  });
}

async function reversal(paymentKey: string, recordedAt: Date): Promise<void> {
  const p = payments.get(paymentKey);
  if (!p) throw new Error(`no payment ${paymentKey}`);
  const pay = await prisma.customerPayment.findUniqueOrThrow({
    where: { id: p.id },
    select: { amountPaise: true },
  });
  await prisma.customerPaymentReturn.create({
    data: {
      organizationId: orgId,
      paymentId: p.id,
      bookingId: p.bookingId,
      idempotencyKey: randomUUID(),
      kind: "REVERSAL",
      amountPaise: pay.amountPaise,
      reason: "ANL2 reversal",
      recordedById: ownerEmployeeId,
      recordedAt,
    },
  });
}

/** The summary for a period, as the given browser sees it. */
async function summaryOf(b: Browser, from = FROM, to = TO) {
  return call(b, "get", `${SUMMARY}?from=${from}&to=${to}`);
}

/** Money keys of a row or total, present or absent. */
const MONEY_KEYS = ["bookedPaise", "collectedPaise", "receivablePaise"] as const;

const rowNamed = (rows: BusinessSummaryRow[], name: string | null): BusinessSummaryRow => {
  const found = rows.find((r) => (r.department?.name ?? null) === name);
  if (!found) throw new Error(`no row ${name}`);
  return found;
};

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

/** RFC 4180 rows of a CSV body (BOM removed). */
function parseCsv(text: string): string[][] {
  return text
    .replace(/^\uFEFF/, "")
    .split("\r\n")
    .filter((line) => line.length > 0)
    .map((line) => line.split(","));
}

/** Integer paise of a rupees cell such as "1234.50" or "-200.00". */
function paiseOf(cell: string): bigint {
  const m = /^(-?)(\d+)\.(\d{2})$/.exec(cell);
  if (!m) throw new Error(`not a rupees cell: ${cell}`);
  const v = BigInt(m[2] as string) * 100n + BigInt(m[3] as string);
  return m[1] === "-" ? -v : v;
}

/** Σ amount of the receipts register for a period (RECEIPT rows positive, REFUND and REVERSAL negative). */
async function registerTotal(from: string, to: string): Promise<bigint> {
  const res = await call(owner, "get", `${REGISTER}?from=${from}&to=${to}`);
  expect(res.status).toBe(200);
  const [header, ...rows] = parseCsv(res.text);
  const col = (header as string[]).indexOf(
    FINANCE_EXPORT_COLUMNS["receipts-register"].at(-1) as string,
  );
  expect(col).toBeGreaterThan(0);
  return rows.reduce((s, r) => s + paiseOf((r as string[])[col] as string), 0n);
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
  for (const d of await prisma.department.findMany({
    where: { organizationId: orgId },
    select: { id: true, code: true },
  })) {
    DEPT.set(d.code, d.id);
  }
  // OPS is archived with no records (left out); ACCOUNTS is archived with records (listed).
  for (const code of ["OPS", "ACCOUNTS"]) {
    await prisma.department.update({
      where: { organizationId_code: { organizationId: orgId, code } },
      data: { archivedAt: new Date("2026-01-01T00:00:00Z") },
    });
  }

  // OWN: own scope, financial key (refused). NOREP: no reports.view. MGR: department SALES, no money key.
  // MGRM: department SALES with the money key. ALL: all scope, ADMIN, no money key.
  await person("OWN", "Asha Own", "SALES", [g("reports", "view", "own")], [MONEY]);
  await person("NOREP", "Bhavna Norep", "SALES", [g("enquiries", "view", "all")]);
  await person("MGR", "Dev Manager", "SALES", [g("reports", "view", "department")]);
  await person("MGRM", "Esha Manager", "SALES", [g("reports", "view", "department")], [MONEY]);
  await person("ALL", "Farid Analyst", "ADMIN", [g("reports", "view", "all")]);

  const cust = await prisma.customer.create({
    data: {
      organizationId: orgId,
      type: "INDIVIDUAL",
      displayName: "ANL2 customer",
      ownerId: ownerEmployeeId,
      createdById: ownerEmployeeId,
    },
  });
  customerId = cust.id;

  // ---- Enquiries created in the period (SALES 4 with 2 won; HOTELS 2 with 1 won; none 1; ACCOUNTS 1) ----
  await enquiryAt("SALES", ist("2026-11-02T10:00:00"), "NEW");
  await enquiryAt("SALES", ist("2026-11-05T10:00:00"), "WON");
  await enquiryAt("SALES", ist("2026-11-09T10:00:00"), "LOST");
  await enquiryAt("SALES", ist("2026-11-30T23:30:00"), "WON"); // in: 23:30 IST on `to`
  await enquiryAt("SALES", ist("2026-10-31T23:50:00"), "NEW"); // out: 23:50 IST the day before
  await enquiryAt("SALES", ist("2026-12-01T00:10:00"), "NEW"); // out: 00:10 IST the day after
  await enquiryAt("HOTELS", ist("2026-11-10T10:00:00"), "WON");
  await enquiryAt("HOTELS", ist("2026-11-12T10:00:00"), "NEW");
  await enquiryAt(null, ist("2026-11-15T10:00:00"), "NEW");
  await enquiryAt("ACCOUNTS", ist("2026-11-20T10:00:00"), "NEW");

  // ---- Quotations created in the period: SALES 2, HOTELS 1, no department 1 (one out of period) ----
  await quotationAt("SALES", ist("2026-11-06T10:00:00"));
  await quotationAt("SALES", ist("2026-11-07T10:00:00"));
  await quotationAt("SALES", ist("2026-10-15T10:00:00"));
  await quotationAt("HOTELS", ist("2026-11-11T10:00:00"));
  await quotationAt(null, ist("2026-11-16T10:00:00"));

  // ---- Bookings (created at their date; the enquiry and quotation behind them are hidden) ----
  await bookingAt({
    key: "B1",
    dept: "SALES",
    createdAt: ist("2026-11-06T11:00:00"),
    status: "CONFIRMED",
    totalPaise: 100000n,
  });
  await bookingAt({
    key: "B2",
    dept: "SALES",
    createdAt: ist("2026-11-08T11:00:00"),
    status: "CANCELLED",
    totalPaise: 50000n,
  });
  await bookingAt({
    key: "B3",
    dept: "SALES",
    createdAt: ist("2026-10-01T11:00:00"),
    status: "CONFIRMED",
    totalPaise: 300000n,
  });
  await bookingAt({
    key: "B4",
    dept: "SALES",
    createdAt: ist("2026-11-25T11:00:00"),
    status: "PENDING_CONFIRMATION",
    totalPaise: 25050n,
  });
  await bookingAt({
    key: "B5",
    dept: "SALES",
    createdAt: ist("2026-12-02T11:00:00"),
    status: "CONFIRMED",
    totalPaise: 10000n,
  });
  await bookingAt({
    key: "H1",
    dept: "HOTELS",
    createdAt: ist("2026-11-11T11:00:00"),
    status: "CONFIRMED",
    totalPaise: 40000n,
  });
  await bookingAt({
    key: "H2",
    dept: "HOTELS",
    createdAt: ist("2026-10-20T11:00:00"),
    status: "CANCELLED",
    totalPaise: 70000n,
  });
  await bookingAt({
    key: "N1",
    dept: null,
    createdAt: ist("2026-11-16T11:00:00"),
    status: "CONFIRMED",
    totalPaise: 20000n,
  });
  await bookingAt({
    key: "A1",
    dept: "ACCOUNTS",
    createdAt: ist("2026-11-20T11:00:00"),
    status: "CONFIRMED",
    totalPaise: 90000n,
  });

  // ---- Receipts, refunds and reversals ----
  await receipt("P1", "B1", 60000n, "2026-11-07", true); // TCS frozen on it: excluded from every money key
  await receipt("P2", "B1", 20000n, "2026-10-30");
  await receipt("P3", "B1", 5000n, "2026-12-02");
  await receipt("P4", "B3", 100000n, "2026-10-05");
  await receipt("P5", "B2", 15000n, "2026-11-04"); // a cancelled booking still counts as cash
  await receipt("P6", "H1", 10000n, "2026-11-11");
  await receipt("P7", "N1", 5000n, "2026-11-15");
  await receipt("P8", "A1", 30000n, "2026-11-20");
  await refund("R1", "P1", 10000n, "2026-11-20"); // in period
  await refund("R2", "P4", 20000n, "2026-11-03"); // in period (SALES negative day)
  await refund("R6", "P3", 5000n, "2026-12-02"); // out of period, still outstanding-relevant
  await reversal("P5", ist("2026-11-12T10:00:00")); // in period
  await reversal("P6", ist("2026-12-01T00:10:00")); // out: 00:10 IST the day after
  await reversal("P7", ist("2026-11-30T23:30:00")); // in: 23:30 IST on `to`
}, 300_000);

afterAll(async () => {
  await app?.close();
  await prisma?.$disconnect();
});

describe("ANL-002 counts by department", () => {
  it("the owner's rows: every active department, archived ones with records, the no-department row last", async () => {
    const res = await summaryOf(owner);
    expect(res.status).toBe(200);
    const body = businessSummarySchema.parse(res.body);
    expect(body.rows.map((r) => r.department?.name ?? null)).toEqual([
      "Accounts",
      "Administration",
      "Hotel Management",
      "Sales",
      "Transportation Management",
      null,
    ]);
    expect(body).toMatchObject({ from: FROM, to: TO, asOf: istDateOf(new Date()) });
  });

  it("SALES: 4 created, 2 won (5000 bps), 2 quotations, 3 bookings created, 1 cancelled", async () => {
    const rows = (await summaryOf(owner)).body.rows as BusinessSummaryRow[];
    expect(rowNamed(rows, "Sales")).toMatchObject({
      enquiriesCreated: 4,
      enquiriesWon: 2,
      conversionBps: 5000,
      quotationsCreated: 2,
      bookingsCreated: 3,
      bookingsCancelled: 1,
    });
  });

  it("HOTELS, the no-department row and ACCOUNTS (archived, with records) carry their own counts", async () => {
    const rows = (await summaryOf(owner)).body.rows as BusinessSummaryRow[];
    expect(rowNamed(rows, "Hotel Management")).toMatchObject({
      enquiriesCreated: 2,
      enquiriesWon: 1,
      conversionBps: 5000,
      quotationsCreated: 1,
      bookingsCreated: 1,
      bookingsCancelled: 0,
    });
    expect(rowNamed(rows, null)).toMatchObject({
      enquiriesCreated: 1,
      enquiriesWon: 0,
      conversionBps: 0,
      quotationsCreated: 1,
      bookingsCreated: 1,
      bookingsCancelled: 0,
    });
    expect(rowNamed(rows, "Accounts")).toMatchObject({
      enquiriesCreated: 1,
      bookingsCreated: 1,
      conversionBps: 0,
    });
  });

  it("departments with nothing to report still appear, as zeros with a null conversion", async () => {
    const rows = (await summaryOf(owner)).body.rows as BusinessSummaryRow[];
    expect(rowNamed(rows, "Administration")).toMatchObject({
      enquiriesCreated: 0,
      bookingsCreated: 0,
      conversionBps: null,
    });
  });

  it("the total row is the server sum of the rows, its conversion from summed won and created", async () => {
    const body = (await summaryOf(owner)).body as BusinessSummary;
    const sum = (
      k:
        | "enquiriesCreated"
        | "enquiriesWon"
        | "quotationsCreated"
        | "bookingsCreated"
        | "bookingsCancelled",
    ) => body.rows.reduce((s, r) => s + r[k], 0);
    expect(body.total).toMatchObject({
      department: null,
      enquiriesCreated: 8,
      enquiriesWon: 3,
      quotationsCreated: 4,
      bookingsCreated: 6,
      bookingsCancelled: 1,
      conversionBps: 3750, // 3 / 8, not an average of the row rates
    });
    expect(body.total).toMatchObject({
      enquiriesCreated: sum("enquiriesCreated"),
      enquiriesWon: sum("enquiriesWon"),
      quotationsCreated: sum("quotationsCreated"),
      bookingsCreated: sum("bookingsCreated"),
      bookingsCancelled: sum("bookingsCancelled"),
    });
    const moneySum = (k: "bookedPaise" | "collectedPaise" | "receivablePaise") =>
      body.rows.reduce((s, r) => s + BigInt(r[k] as string), 0n);
    expect(body.total.bookedPaise).toBe(moneySum("bookedPaise").toString());
    expect(body.total.collectedPaise).toBe(moneySum("collectedPaise").toString());
    expect(body.total.receivablePaise).toBe(moneySum("receivablePaise").toString());
  });
});

describe("ANL-002 money by key", () => {
  it("the owner's figures: booked, collected and receivable per department and in total", async () => {
    const rows = (await summaryOf(owner)).body.rows as BusinessSummaryRow[];
    expect(rowNamed(rows, "Sales")).toMatchObject({
      bookedPaise: "125050",
      collectedPaise: "30000",
      receivablePaise: "285050",
    });
    expect(rowNamed(rows, "Hotel Management")).toMatchObject({
      bookedPaise: "40000",
      collectedPaise: "10000",
      receivablePaise: "40000",
    });
    expect(rowNamed(rows, null)).toMatchObject({
      bookedPaise: "20000",
      collectedPaise: "0",
      receivablePaise: "20000",
    });
    expect(rowNamed(rows, "Accounts")).toMatchObject({
      bookedPaise: "90000",
      collectedPaise: "30000",
      receivablePaise: "60000",
    });
    expect((await summaryOf(owner)).body.total).toMatchObject({
      bookedPaise: "275050",
      collectedPaise: "70000",
      receivablePaise: "405050",
    });
  });

  it("the money keys are absent without sensitive.financial_reports (never null), in rows and total", async () => {
    for (const who of [P("ALL").browser, P("MGR").browser]) {
      const res = await summaryOf(who);
      expect(res.status).toBe(200);
      const body = res.body as BusinessSummary;
      for (const row of [...body.rows, body.total]) {
        for (const k of MONEY_KEYS) expect(Object.keys(row)).not.toContain(k);
      }
      expect(keysDeep(res.body).filter((k) => BUSINESS_SUMMARY_MONEY_KEY.test(k))).toEqual([]);
    }
  });

  it("with the key, a department manager sees the money of their department only", async () => {
    const res = await summaryOf(P("MGRM").browser);
    expect(res.status).toBe(200);
    const rows = res.body.rows as BusinessSummaryRow[];
    expect(rows.map((r) => r.department?.name)).toEqual(["Sales"]);
    expect(rowNamed(rows, "Sales")).toMatchObject({
      bookedPaise: "125050",
      collectedPaise: "30000",
      receivablePaise: "285050",
    });
    expect(res.body.total).toMatchObject({ bookedPaise: "125050", collectedPaise: "30000" });
  });

  it("the counts are the same whatever the audience; only the money differs", async () => {
    const full = (await summaryOf(owner)).body as BusinessSummary;
    const plain = (await summaryOf(P("ALL").browser)).body as BusinessSummary;
    const strip = (r: BusinessSummaryRow) =>
      Object.fromEntries(Object.entries(r).filter(([k]) => !MONEY_KEYS.includes(k as never)));
    expect(plain.rows.map(strip)).toEqual(full.rows.map(strip));
    expect(strip(plain.total)).toEqual(strip(full.total));
  });
});

describe("ANL-002 reach (reports.view scope)", () => {
  it("all scope sees every department and the no-department row", async () => {
    const rows = (await summaryOf(P("ALL").browser)).body.rows as BusinessSummaryRow[];
    expect(rows.map((r) => r.department?.name ?? null)).toContain(null);
    expect(rows.map((r) => r.department?.name)).toContain("Hotel Management");
  });

  it("department scope sees its own department only, with no no-department row", async () => {
    const res = await summaryOf(P("MGR").browser);
    expect(res.status).toBe(200);
    const rows = res.body.rows as BusinessSummaryRow[];
    expect(rows.map((r) => r.department?.departmentId)).toEqual([deptId("SALES")]);
    expect(rows.some((r) => r.department === null)).toBe(false);
    expect(res.body.total).toMatchObject({ enquiriesCreated: 4, bookingsCreated: 3 });
  });

  it("own scope is 403 naming reports.view, as is a caller without reports.view", async () => {
    const own = await summaryOf(P("OWN").browser);
    expect(own.status).toBe(403);
    expect(own.body.requiredPermission).toBe("reports.view");
    const none = await summaryOf(P("NOREP").browser);
    expect(none.status).toBe(403);
    expect(none.body.requiredPermission).toBe("reports.view");
  });
});

describe("ANL-002 collected equals the receipts register", () => {
  it("the period total equals the receipts register total for the same period", async () => {
    const body = (await summaryOf(owner)).body as BusinessSummary;
    expect(body.total.collectedPaise).toBe("70000");
    expect(await registerTotal(FROM, TO)).toBe(70000n);
  });

  it("a negative period: a refund with no receipt makes collected negative, as the register does", async () => {
    const res = await summaryOf(owner, "2026-11-02", "2026-11-04");
    const rows = res.body.rows as BusinessSummaryRow[];
    // 4 Nov receipt of the cancelled booking (+15000), 3 Nov refund (−20000) of the SALES payment.
    expect(rowNamed(rows, "Sales").collectedPaise).toBe("-5000");
    expect(res.body.total.collectedPaise).toBe("-5000");
    expect(await registerTotal("2026-11-02", "2026-11-04")).toBe(-5000n);
  });

  it("TCS is excluded: the receipt day's collected is the receipt amount, not the amount plus TCS", async () => {
    const res = await summaryOf(owner, "2026-11-07", "2026-11-07");
    expect(rowNamed(res.body.rows, "Sales").collectedPaise).toBe("60000");
    expect(await registerTotal("2026-11-07", "2026-11-07")).toBe(60000n);
  });
});

describe("ANL-002 receivable as of today", () => {
  it("includes bookings created before and after the period, excludes cancelled bookings", async () => {
    const rows = (await summaryOf(owner, "2026-11-20", "2026-11-20")).body
      .rows as BusinessSummaryRow[];
    // Sales: B1 30000 (created in period), B3 220000 (October), B4 25050, B5 10000 (December).
    expect(rowNamed(rows, "Sales").receivablePaise).toBe("285050");
    // The period has no bookings created on the day, yet receivable does not depend on the period.
    expect(rowNamed(rows, "Sales").bookedPaise).toBe("0");
    expect(rowNamed(rows, "Hotel Management").receivablePaise).toBe("40000");
  });
});

describe("ANL-002 IST boundaries", () => {
  it("a one-day period on `to` (30 Nov) counts the 23:30 IST enquiry and reversal", async () => {
    const res = await summaryOf(owner, TO, TO);
    const rows = res.body.rows as BusinessSummaryRow[];
    expect(rowNamed(rows, "Sales")).toMatchObject({
      enquiriesCreated: 1,
      enquiriesWon: 1,
      conversionBps: 10000,
    });
    expect(rowNamed(rows, null).collectedPaise).toBe("-5000");
  });

  it("the day after `to` (1 Dec) excludes the 00:10 IST enquiry and counts the 00:10 IST reversal", async () => {
    const res = await summaryOf(owner, "2026-12-01", "2026-12-01");
    const rows = res.body.rows as BusinessSummaryRow[];
    expect(rowNamed(rows, "Sales").enquiriesCreated).toBe(1);
    expect(rowNamed(rows, "Hotel Management").collectedPaise).toBe("-10000");
    expect(await registerTotal("2026-12-01", "2026-12-01")).toBe(-10000n);
  });
});

describe("ANL-002 query validation", () => {
  it("400 on a missing key, an extra key, an inverted range and a 367-day range", async () => {
    const o = owner;
    expect((await call(o, "get", `${SUMMARY}?from=${FROM}`)).status).toBe(400);
    expect((await call(o, "get", `${SUMMARY}?from=${FROM}&to=${TO}&department=SALES`)).status).toBe(
      400,
    );
    expect((await call(o, "get", `${SUMMARY}?from=${TO}&to=${FROM}`)).status).toBe(400);
    expect((await call(o, "get", `${SUMMARY}?from=2026-01-01&to=2027-01-02`)).status).toBe(400);
  });

  it("a 366-day range is accepted", async () => {
    expect((await call(owner, "get", `${SUMMARY}?from=2026-01-01&to=2027-01-01`)).status).toBe(200);
  });
});
