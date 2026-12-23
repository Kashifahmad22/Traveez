/**
 * BOOK-003-BE payment status on booking views (AC-15, D-095) on PostgreSQL through the real API (database
 * b3_be). Covers: the four statuses (UNPAID, PARTIALLY_PAID with an overdue instalment, PAID, REFUNDED on a
 * cancelled booking) and `overdue` (true only for an unpaid instalment whose due date has passed; never for a
 * cancelled booking); the list row, the detail and the payments view agree for every booking; a COMMERCIAL
 * (sales) and an OPERATIONAL (operations) user see the status and nothing else about payments (`paymentLeakKeys`
 * empty) while the ledger and the receipt stay 403 for them.
 */
import { randomUUID } from "node:crypto";
import { bookingPaymentStatusSchema, paymentLeakKeys } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATES } from "../../src/db/seed-data";
import { createEmployee, login } from "./support/fixtures";
import { API, call, g, setupCrm3, who, type Crm3Context } from "./support/crm4";
import {
  approverGrants,
  B,
  costGrants,
  COST_KEYS,
  type Fixture,
  freshBooking,
  hotelRecord,
  kolkataDate,
  salesGrants,
  vehicleRecord,
} from "./support/fin1";
import type { Browser } from "./support/http";

const REASON = "BOOK-003 test reason";

let ctx: Crm3Context;
let f: Fixture;
/** Operations template plus the booking and enquiry reads needed to list the test bookings. */
let ops: Browser;

type Scenario = { key: string; bookingId: string; total: bigint; receiptPaymentId?: string };
const sc: Record<string, Scenario> = {};

const scheduleUrl = (id: string) => `${B}/${id}/schedule`;
const inst = (label: string, dueDate: string, amount: bigint | string | number) => ({
  label,
  dueDate,
  amountPaise: String(amount),
});
const PAST = kolkataDate(-5);
const FUTURE = kolkataDate(30);
const today = kolkataDate(0);

const template = (name: string) => {
  const t = DEFAULT_TEMPLATES.find((x) => x.name === name);
  if (!t) throw new Error(`no default template ${name}`);
  return t;
};

/** Creates an employee of organisation A with the grants, logs in and returns the browser. */
async function person(
  email: string,
  departmentCode: string,
  grants: ReturnType<typeof g>[],
  sensitive: string[] = [],
): Promise<Browser> {
  await createEmployee(ctx.prisma, ctx.orgA, {
    email,
    name: email.split("@")[0] ?? email,
    departmentCode,
    grants,
    sensitive: sensitive as never,
  });
  return login(ctx.app, email);
}

const totalOf = async (bookingId: string): Promise<bigint> => {
  const res = await call(ctx.owner, "get", `${B}/${bookingId}/payments`);
  return BigInt((res.body.summary as { totalPaise: string }).totalPaise);
};

const received = (bookingId: string, amount: bigint | string | number) =>
  call(ctx.owner, "post", `${B}/${bookingId}/payments`, {
    idempotencyKey: randomUUID(),
    amountPaise: String(amount),
    method: "BANK_TRANSFER",
    status: "RECEIVED",
    paidOn: today,
  });

const schedule = (bookingId: string, instalments: ReturnType<typeof inst>[]) =>
  call(ctx.owner, "put", scheduleUrl(bookingId), { expectedRevision: 0, instalments });

const cancel = (bookingId: string) =>
  call(ctx.owner, "post", `${B}/${bookingId}/status`, {
    expectedVersion: 1,
    to: "CANCELLED",
    reason: "Customer cancelled the trip",
  });

const refund = (paymentId: string, amount: bigint | string | number) =>
  call(ctx.owner, "post", `${API}/payments/${paymentId}/refunds`, {
    kind: "REFUND",
    idempotencyKey: randomUUID(),
    amountPaise: String(amount),
    method: "UPI",
    returnedOn: today,
    reason: REASON,
  });

/** The booking's payment status as each view shows it. */
type Expected = { status: string; overdue: boolean };
const EXPECTED: Record<string, Expected> = {
  unpaid: { status: "UNPAID", overdue: false },
  overdue: { status: "PARTIALLY_PAID", overdue: true },
  paid: { status: "PAID", overdue: false },
  refunded: { status: "REFUNDED", overdue: false },
  cancelledOverdue: { status: "UNPAID", overdue: false },
};

beforeAll(async () => {
  ctx = await setupCrm3({
    SALES: salesGrants,
    APPROVER: approverGrants,
  });
  // Costs holder: prices the quotations (the sensitive cost keys are not needed to read a booking).
  await createEmployee(ctx.prisma, ctx.orgA, {
    email: "b3-costs@ghar.test",
    name: "B3 costs",
    departmentCode: "SALES",
    grants: costGrants,
    sensitive: [...COST_KEYS] as never,
  });
  const costs = await login(ctx.app, "b3-costs@ghar.test");
  // Operations template: no finance key, no sensitive key; it may read the bookings it is given.
  const widened = [g("bookings", "view", "all"), g("enquiries", "view", "all")];
  const kept = template("Operations").grants.filter(
    (x) => !widened.some((w) => w.module === x.module && w.action === x.action),
  );
  ops = await person("b3-ops@ghar.test", "OPS", [...kept, ...widened]);

  // Pricing needs a default GST registration of the organisation (as in the FIN-001 spec).
  const reg = await ctx.owner.post(`${API}/gst-registrations`, {
    gstin: "07ABCDE1234F1Z5",
    stateCode: "07",
    registrationType: "REGULAR",
    effectiveFrom: "2026-04-01",
    isDefault: true,
    reason: REASON,
  });
  if (reg.status !== 201) throw new Error(`gst failed ${reg.status} ${JSON.stringify(reg.body)}`);

  const hotelId = await hotelRecord(ctx);
  const vehicleId = await vehicleRecord(ctx);
  f = { ctx, sales: who(ctx, "SALES"), costs, approver: who(ctx, "APPROVER"), hotelId, vehicleId };

  for (const key of ["unpaid", "overdue", "paid", "refunded", "cancelledOverdue"]) {
    const b = await freshBooking(f, `b3-${key}`);
    sc[key] = { key, bookingId: b.bookingId, total: 0n };
    sc[key].total = await totalOf(b.bookingId);
  }

  // UNPAID: nothing received, no schedule.

  // PARTIALLY_PAID with an overdue instalment: the advance (past due) is only partly covered.
  const ov = sc.overdue as Scenario;
  const half = ov.total / 2n;
  expect(
    (
      await schedule(ov.bookingId, [
        inst("Advance", PAST, half),
        inst("Balance", FUTURE, ov.total - half),
      ])
    ).status,
  ).toBe(200);
  expect((await received(ov.bookingId, 1000)).status).toBe(201);

  // PAID: the whole total, against a schedule whose instalment is in the past.
  const paid = sc.paid as Scenario;
  expect((await schedule(paid.bookingId, [inst("Full", PAST, paid.total)])).status).toBe(200);
  expect((await received(paid.bookingId, paid.total)).status).toBe(201);

  // REFUNDED: money received, then the booking cancelled and the money refunded in full.
  const ref = sc.refunded as Scenario;
  expect((await schedule(ref.bookingId, [inst("Full", PAST, ref.total)])).status).toBe(200);
  const rec = await received(ref.bookingId, 2000);
  expect(rec.status).toBe(201);
  ref.receiptPaymentId = rec.body.id as string;
  expect((await cancel(ref.bookingId)).status).toBe(200);
  expect((await refund(ref.receiptPaymentId, 2000)).status).toBe(201);

  // Cancelled, unpaid, with a past-due instalment: a cancelled booking is never overdue.
  const co = sc.cancelledOverdue as Scenario;
  expect((await schedule(co.bookingId, [inst("Full", PAST, co.total)])).status).toBe(200);
  expect((await cancel(co.bookingId)).status).toBe(200);

  // A RECEIVED payment of the overdue booking: the receipt must stay 403 for non-finance users.
  const pay = await received(ov.bookingId, 500);
  ov.receiptPaymentId = pay.body.id as string;
}, 300_000);

afterAll(async () => {
  await ctx?.close();
});

// ---------------------------------------------------------------------------------------------------------
describe("payment status: the four statuses and overdue", () => {
  it.each(Object.keys(EXPECTED))(
    "%s: the detail carries the expected status and overdue flag",
    async (key) => {
      const s = sc[key] as Scenario;
      const detail = await call(f.sales, "get", `${B}/${s.bookingId}`);
      expect(detail.status).toBe(200);
      expect(bookingPaymentStatusSchema.parse(detail.body.paymentStatus)).toEqual(EXPECTED[key]);
    },
  );

  it("a cancelled booking is never overdue, and the cancelled refunded booking is REFUNDED", async () => {
    const co = await call(f.sales, "get", `${B}/${sc.cancelledOverdue?.bookingId}`);
    expect(co.body.status).toBe("CANCELLED");
    expect(co.body.paymentStatus).toEqual({ status: "UNPAID", overdue: false });
    const rf = await call(f.sales, "get", `${B}/${sc.refunded?.bookingId}`);
    expect(rf.body.status).toBe("CANCELLED");
    expect(rf.body.paymentStatus).toEqual({ status: "REFUNDED", overdue: false });
  });

  it("the overdue flag agrees with the schedule view: some instalment outstanding past its due date", async () => {
    for (const key of Object.keys(EXPECTED)) {
      const s = sc[key] as Scenario;
      const schedule = await call(ctx.owner, "get", scheduleUrl(s.bookingId));
      const overduePaise = BigInt(schedule.body.current?.overduePaise ?? "0");
      expect(overduePaise > 0n, key).toBe(EXPECTED[key]?.overdue);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("AC-15: payment status: COMMERCIAL and OPERATIONAL audiences, leak guard, agreement with the ledger", () => {
  const ids = (): string[] => Object.values(sc).map((s) => s.bookingId);

  it("a sales user (COMMERCIAL, no finance or sensitive key) sees the status in the list and the detail", async () => {
    const list = await call(f.sales, "get", `${B}?pageSize=100`);
    expect(list.status).toBe(200);
    expect(paymentLeakKeys(list.body)).toEqual([]);
    const rows = list.body.items as { id: string; audience: string; paymentStatus: unknown }[];
    for (const key of Object.keys(EXPECTED)) {
      const s = sc[key] as Scenario;
      const row = rows.find((r) => r.id === s.bookingId);
      expect(row, key).toBeDefined();
      expect(row?.audience, key).toBe("COMMERCIAL");
      expect(row?.paymentStatus, key).toEqual(EXPECTED[key]);
    }
    const detail = await call(f.sales, "get", `${B}/${sc.overdue?.bookingId}`);
    expect(detail.body.audience).toBe("COMMERCIAL");
    expect(paymentLeakKeys(detail.body)).toEqual([]);
  });

  it("an operations user (OPERATIONAL, no finance or sensitive key) sees the status and nothing else", async () => {
    const list = await call(ops, "get", `${B}?pageSize=100`);
    expect(list.status).toBe(200);
    expect(paymentLeakKeys(list.body)).toEqual([]);
    const rows = list.body.items as { id: string; audience: string; paymentStatus: unknown }[];
    for (const key of Object.keys(EXPECTED)) {
      const s = sc[key] as Scenario;
      const row = rows.find((r) => r.id === s.bookingId);
      expect(row, key).toBeDefined();
      expect(row?.audience, key).toBe("OPERATIONAL");
      expect(row?.paymentStatus, key).toEqual(EXPECTED[key]);
    }
    const detail = await call(ops, "get", `${B}/${sc.overdue?.bookingId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.audience).toBe("OPERATIONAL");
    expect(detail.body.paymentStatus).toEqual(EXPECTED.overdue);
    expect(paymentLeakKeys(detail.body)).toEqual([]);
  });

  it("both audiences are refused the ledger and the receipt (403)", async () => {
    const payment = sc.overdue?.receiptPaymentId ?? "";
    for (const who of [f.sales, ops]) {
      expect((await call(who, "get", `${B}/${sc.overdue?.bookingId}/payments`)).status).toBe(403);
      const pdf = await who.get(`${API}/payments/${payment}/receipt`);
      expect(pdf.status).toBe(403);
    }
  });

  it("list status equals detail status equals the payments view status, for every booking", async () => {
    const list = await call(f.sales, "get", `${B}?pageSize=100`);
    const rows = list.body.items as { id: string; paymentStatus: { status: string } }[];
    for (const id of ids()) {
      const detail = await call(f.sales, "get", `${B}/${id}`);
      const view = await call(ctx.owner, "get", `${B}/${id}/payments`);
      const row = rows.find((r) => r.id === id);
      const ledgerStatus = (view.body.summary as { status: string }).status;
      expect(row?.paymentStatus.status, id).toBe(ledgerStatus);
      expect(detail.body.paymentStatus.status, id).toBe(ledgerStatus);
    }
  });

  // Query count: the list loads the payments and the schedule revisions of the page in one query each (the
  // loader in apps/api/src/payments/payment-status.ts), whatever the page size. Not asserted here: the
  // Prisma query log is not exposed by the booted test app; the loader's shape is the guard.
});
