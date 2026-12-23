/**
 * FIN-008-BE supplier bills and payments (D-091) on PostgreSQL through the real API (own database per run).
 * Covers: INR and THB bills, GST and ITC rules, duplicate bill numbers (case and spaces, allowed again after a
 * cancellation), suppliers of another organisation and archived ones, booking scope and service ownership,
 * supplier_mismatch, payments with TDS reaching PAID, exceeds_outstanding (sequential and concurrent),
 * idempotent replays (200, 409, concurrent duplicates), payment dates, INR rules, TDS rules, reversals,
 * cancellation, record scope (own, department, organisation), the sensitive key on every route, the list
 * filters and overdue flag, the append-only triggers and the audit rows.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEmployee, login } from "./support/fixtures";
import { API, call, g, setupCrm3, type Crm3Context } from "./support/crm4";
import {
  approverGrants,
  costGrants,
  COST_KEYS,
  freshBooking,
  hotelRecord,
  kolkataDate,
  salesGrants,
  vehicleRecord,
  type Fixture,
} from "./support/fin1";
import type { Browser } from "./support/http";

const SB = `${API}/supplier-bills`;
const SP = `${API}/supplier-payments`;
const SENSITIVE = "sensitive.supplier_payments";
const FIN_ALL = [
  g("finance", "view", "all"),
  g("finance", "create", "all"),
  g("finance", "edit", "all"),
  g("finance", "approve", "all"),
];
const FIN_OWN = [
  g("finance", "view", "own"),
  g("finance", "create", "own"),
  g("finance", "edit", "own"),
  g("finance", "approve", "own"),
];
const FIN_DEPT = [
  g("finance", "view", "department"),
  g("finance", "create", "department"),
  g("finance", "edit", "department"),
  g("finance", "approve", "department"),
];

let ctx: Crm3Context;
let f: Fixture;
/** finance.* at scope all, sensitive.supplier_payments. */
let acc: Browser;
/** finance.* at scope own (ACCOUNTS): the creator of most test bills. */
let accOwnA: Browser;
let accOwnAId = "";
/** finance.* at scope own (ACCOUNTS): another employee, who sees none of accOwnA's bills. */
let accOwnB: Browser;
/** finance.* at scope department (ACCOUNTS). */
let accDept: Browser;
/** finance.* at scope own (SALES): creates bills in the SALES department. */
let salesFin: Browser;
/** finance.view at scope all, sensitive key, no write key. */
let finView: Browser;
/** finance.* at scope all, WITHOUT sensitive.supplier_payments. */
let noSens: Browser;
/** A finance user of organisation B with every key. */
let orgBFin: Browser;

let hotelSupA = "";
let hotelSupB = "";
let orgBSupplier = "";
let bookingA = "";
let bookingB = "";
let serviceB = "";

async function person(
  email: string,
  dept: string,
  grants: ReturnType<typeof g>[],
  sensitive: string[] = [],
): Promise<Browser> {
  await createEmployee(ctx.prisma, ctx.orgA, {
    email,
    name: email.split("@")[0] ?? email,
    departmentCode: dept,
    grants,
    sensitive: sensitive as never,
  });
  return login(ctx.app, email);
}

type Res = Awaited<ReturnType<typeof call>>;

/** A supplier bill of the INR kind, unique number, due in ten days; overrides by `extra`. */
const newBill = (b: Browser, extra: Record<string, unknown> = {}): Promise<Res> =>
  call(b, "post", SB, {
    supplierId: hotelSupA,
    billNo: `INV-${randomUUID().slice(0, 8)}`,
    billDate: kolkataDate(-30),
    dueDate: kolkataDate(10),
    currency: "INR",
    amountMinor: "100000",
    gstMinor: "9000",
    itcEligible: true,
    ...extra,
  });

/** An INR bill created and asserted: returns its id. */
async function inrBill(b: Browser = acc, extra: Record<string, unknown> = {}): Promise<string> {
  const r = await newBill(b, extra);
  if (r.status !== 201) throw new Error(`bill failed ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.id as string;
}

/** A payment on a bill; the body is an INR payment unless `extra` says otherwise. */
const pay = (b: Browser, billId: string, extra: Record<string, unknown> = {}): Promise<Res> =>
  call(b, "post", `${SB}/${billId}/payments`, {
    idempotencyKey: randomUUID(),
    amountMinor: "10000",
    tdsMinor: "0",
    paidOn: kolkataDate(0),
    method: "BANK_TRANSFER",
    reference: "UTR-FIN8",
    ...extra,
  });

const reverse = (b: Browser, paymentId: string, reason = "Entered against the wrong bill") =>
  call(b, "post", `${SP}/${paymentId}/reverse`, { reason });

const cancel = (b: Browser, billId: string, reason = "Entered in error, re-entered") =>
  call(b, "post", `${SB}/${billId}/cancel`, { reason });

const get = (b: Browser, billId: string) => call(b, "get", `${SB}/${billId}`);

/** The rule code of a 422 (first field error) or the problem code of another answer. */
const ruleOf = (res: Res): string | undefined =>
  (res.body.fieldErrors as { code: string }[] | undefined)?.[0]?.code ?? res.body.code;

/** The detail of a bill as the owner sees it (for state assertions). */
async function detail(billId: string): Promise<Res["body"]> {
  const r = await get(acc, billId);
  if (r.status !== 200) throw new Error(`detail failed ${r.status}`);
  return r.body;
}

beforeAll(async () => {
  ctx = await setupCrm3({ SALES: salesGrants, APPROVER: approverGrants });
  const sales = ctx.browsers.SALES;
  const approver = ctx.browsers.APPROVER;
  if (!sales || !approver) throw new Error("setup people missing");
  f = {
    ctx,
    sales,
    costs: await person("fin8-costs@ghar.test", "SALES", costGrants, [...COST_KEYS]),
    approver,
    hotelId: "",
    vehicleId: "",
  };
  f.hotelId = await hotelRecord(ctx);
  f.vehicleId = await vehicleRecord(ctx);
  const hotel = await ctx.prisma.hotel.findUniqueOrThrow({
    where: { id: f.hotelId },
    select: { supplierId: true },
  });
  hotelSupA = hotel.supplierId;

  acc = await person("fin8-acc@ghar.test", "ACCOUNTS", FIN_ALL, [SENSITIVE]);
  accOwnA = await person("fin8-own-a@ghar.test", "ACCOUNTS", FIN_OWN, [SENSITIVE]);
  accOwnAId = (
    await ctx.prisma.employee.findFirstOrThrow({
      where: { organizationId: ctx.orgA, name: "fin8-own-a" },
      select: { id: true },
    })
  ).id;
  accOwnB = await person("fin8-own-b@ghar.test", "ACCOUNTS", FIN_OWN, [SENSITIVE]);
  accDept = await person("fin8-dept@ghar.test", "ACCOUNTS", FIN_DEPT, [SENSITIVE]);
  salesFin = await person("fin8-sales-fin@ghar.test", "SALES", FIN_OWN, [SENSITIVE]);
  finView = await person(
    "fin8-view@ghar.test",
    "ACCOUNTS",
    [g("finance", "view", "all")],
    [SENSITIVE],
  );
  noSens = await person("fin8-nosens@ghar.test", "ACCOUNTS", FIN_ALL, []);

  await createEmployee(ctx.prisma, ctx.orgB, {
    email: "fin8-orgb@ghar-b.test",
    name: "Org B finance",
    departmentCode: "ACCOUNTS",
    grants: FIN_ALL,
    sensitive: [SENSITIVE] as never,
  });
  orgBFin = await login(ctx.app, "fin8-orgb@ghar-b.test");

  const sup = await ctx.owner.post(`${API}/hotel-suppliers`, {
    category: "HOTEL",
    name: "Fin8 hotel B",
  });
  if (sup.status !== 201) throw new Error(`supplier B failed ${sup.status}`);
  hotelSupB = sup.body.id as string;

  const orgBOwner = await ctx.prisma.employee.findFirstOrThrow({
    where: { organizationId: ctx.orgB },
    select: { id: true },
  });
  const orgBSup = await ctx.prisma.supplier.create({
    data: {
      organizationId: ctx.orgB,
      category: "HOTEL",
      name: "Org B hotel",
      ownerId: orgBOwner.id,
      createdById: orgBOwner.id,
    },
    select: { id: true },
  });
  orgBSupplier = orgBSup.id;

  const reg = await ctx.owner.post(`${API}/gst-registrations`, {
    gstin: "07ABCDE1234F1Z5",
    stateCode: "07",
    registrationType: "REGULAR",
    effectiveFrom: "2026-04-01",
    isDefault: true,
    reason: "FIN-008 test reason",
  });
  if (reg.status !== 201) throw new Error(`gst failed ${reg.status}`);

  bookingA = await freshBooking(f, "Fin8 trip A").then((b) => b.bookingId);
  bookingB = await freshBooking(f, "Fin8 trip B").then((b) => b.bookingId);
  serviceB = await hotelServiceOf(bookingB);
}, 240_000);

afterAll(async () => {
  await ctx.close();
});

/** The first HOTEL service of a booking (BOOK-002, created by the conversion). */
async function hotelServiceOf(bookingId: string): Promise<string> {
  const list = await call(ctx.owner, "get", `${API}/bookings/${bookingId}/services`);
  const svc = (list.body.services as { id: string; category: string }[]).find(
    (s) => s.category === "HOTEL",
  );
  if (!svc) throw new Error("no hotel service");
  return svc.id;
}

describe("bills: INR and THB, GST and ITC rules", () => {
  it("an INR bill is created with its GST, ITC flag and supplier reference; the view is UNPAID", async () => {
    const r = await newBill(acc, { billNo: "INR-GST-1", itcEligible: true });
    expect(r.status).toBe(201);
    expect(r.body.currency).toBe("INR");
    expect(r.body.amountMinor).toBe("100000");
    expect(r.body.gstMinor).toBe("9000");
    expect(r.body.itcEligible).toBe(true);
    expect(r.body.status).toBe("UNPAID");
    expect(r.body.settledMinor).toBe("0");
    expect(r.body.outstandingMinor).toBe("100000");
    expect(r.body.supplier).toMatchObject({ supplierId: hotelSupA, category: "HOTEL" });
    expect(r.body.allowedActions).toEqual(["pay", "cancel"]);
    expect(r.body.payments).toEqual([]);
    expect(r.body.createdBy.employeeId).toBeDefined();
  });

  it("an INR bill needs its GST (0 when none), and GST cannot exceed the total", async () => {
    const missing = await newBill(acc, { gstMinor: undefined });
    expect(missing.status).toBe(400);
    const over = await newBill(acc, { gstMinor: "100001" });
    expect(over.status).toBe(400);
    const none = await newBill(acc, { gstMinor: "0", itcEligible: false });
    expect(none.status).toBe(201);
    expect(none.body.gstMinor).toBe("0");
  });

  it("a THB bill carries no GST and no ITC flag; its amount is in baht paise", async () => {
    const r = await newBill(acc, {
      currency: "THB",
      amountMinor: "50000",
      gstMinor: undefined,
      itcEligible: false,
    });
    expect(r.status).toBe(201);
    expect(r.body.currency).toBe("THB");
    expect(r.body.gstMinor).toBeNull();
    expect(r.body.itcEligible).toBe(false);
    const withGst = await newBill(acc, { currency: "THB", gstMinor: "100" });
    expect(withGst.status).toBe(400);
    const withItc = await newBill(acc, {
      currency: "THB",
      gstMinor: undefined,
      itcEligible: true,
    });
    expect(withItc.status).toBe(400);
  });

  it("a due date before the bill date, a zero amount and an unknown currency are refused", async () => {
    expect(
      (await newBill(acc, { dueDate: kolkataDate(-40), billDate: kolkataDate(-30) })).status,
    ).toBe(400);
    expect((await newBill(acc, { amountMinor: "0" })).status).toBe(400);
    expect((await newBill(acc, { currency: "XYZ" })).status).toBe(400);
  });
});

describe("bills: duplicates and suppliers", () => {
  it("the same supplier and bill number among live bills is refused (case and spaces ignored)", async () => {
    const first = await newBill(acc, { billNo: "DUP-100" });
    expect(first.status).toBe(201);
    const variant = await newBill(acc, { billNo: " dup - 100 " });
    expect(variant.status).toBe(422);
    expect(ruleOf(variant)).toBe("duplicate_bill");
    const otherSupplier = await newBill(acc, { billNo: "DUP-100", supplierId: hotelSupB });
    expect(otherSupplier.status).toBe(201);
  });

  it("a cancelled bill frees its number: the same number is accepted again", async () => {
    const first = await newBill(acc, { billNo: "REUSE-7" });
    expect(first.status).toBe(201);
    expect((await cancel(acc, first.body.id as string)).status).toBe(200);
    const again = await newBill(acc, { billNo: "REUSE-7" });
    expect(again.status).toBe(201);
  });

  it("a supplier of another organisation, or a missing one, is 422 supplier_not_found", async () => {
    const foreign = await newBill(acc, { supplierId: orgBSupplier });
    expect(foreign.status).toBe(422);
    expect(ruleOf(foreign)).toBe("supplier_not_found");
    const missing = await newBill(acc, { supplierId: randomUUID() });
    expect(ruleOf(missing)).toBe("supplier_not_found");
  });

  it("an archived supplier may still be billed (bills arrive late)", async () => {
    const sup = await ctx.owner.post(`${API}/hotel-suppliers`, {
      category: "HOTEL",
      name: "Fin8 archived hotel",
    });
    expect(sup.status).toBe(201);
    await ctx.prisma.supplier.update({
      where: { id: sup.body.id as string },
      data: { archivedAt: new Date() },
    });
    const r = await newBill(acc, { supplierId: sup.body.id as string });
    expect(r.status).toBe(201);
  });
});

describe("bills: booking link and services", () => {
  it("a booking the caller cannot finance is 404 (own scope, another sales owner)", async () => {
    const r = await newBill(accOwnA, { bookingId: bookingA, bookingServiceId: undefined });
    expect(r.status).toBe(404);
    const ok = await newBill(acc, { bookingId: bookingA });
    expect(ok.status).toBe(201);
    expect(ok.body.booking).toEqual({ bookingId: bookingA, number: expect.any(String) });
  });

  it("a service of another booking is 404; the service must belong to the given booking", async () => {
    const r = await newBill(acc, { bookingId: bookingA, bookingServiceId: serviceB });
    expect(r.status).toBe(404);
  });

  it("a service with a different supplier is 422 supplier_mismatch; the same supplier is accepted", async () => {
    const set = await call(ctx.owner, "patch", `${API}/bookings/${bookingB}/services/${serviceB}`, {
      expectedVersion: 1,
      supplierId: hotelSupA,
    });
    expect(set.status).toBe(200);
    const mismatch = await newBill(acc, {
      bookingId: bookingB,
      bookingServiceId: serviceB,
      supplierId: hotelSupB,
    });
    expect(mismatch.status).toBe(422);
    expect(ruleOf(mismatch)).toBe("supplier_mismatch");
    const linked = await newBill(acc, {
      bookingId: bookingB,
      bookingServiceId: serviceB,
      supplierId: hotelSupA,
    });
    expect(linked.status).toBe(201);
    expect(linked.body.bookingService).toMatchObject({ serviceId: serviceB, lineNo: 1 });
  });
});

describe("payments: settlement, limits and reversals", () => {
  it("INR payments with TDS settle the bill to PAID; the view counts amount plus TDS", async () => {
    const id = await inrBill(acc, { amountMinor: "100000", gstMinor: "0", itcEligible: false });
    const r = await pay(acc, id, { amountMinor: "90000", tdsMinor: "10000" });
    expect(r.status).toBe(201);
    expect(r.body.status).toBe("PAID");
    expect(r.body.settledMinor).toBe("100000");
    expect(r.body.outstandingMinor).toBe("0");
    expect(r.body.allowedActions).toEqual([]);
    expect(r.body.payments[0]).toMatchObject({
      amountMinor: "90000",
      tdsMinor: "10000",
      inrPaise: null,
      canReverse: true,
      reversal: null,
    });
  });

  it("a part payment is PARTIALLY_PAID; a payment above the outstanding is 422 exceeds_outstanding", async () => {
    const id = await inrBill(acc, { amountMinor: "50000", gstMinor: "0", itcEligible: false });
    expect((await pay(acc, id, { amountMinor: "30000" })).body.status).toBe("PARTIALLY_PAID");
    const over = await pay(acc, id, { amountMinor: "20001" });
    expect(over.status).toBe(422);
    expect(ruleOf(over)).toBe("exceeds_outstanding");
    const tdsOver = await pay(acc, id, { amountMinor: "19000", tdsMinor: "1001" });
    expect(ruleOf(tdsOver)).toBe("exceeds_outstanding");
    const last = await pay(acc, id, { amountMinor: "20000" });
    expect(last.body.status).toBe("PAID");
  });

  it("concurrent payments that together exceed the outstanding: exactly one succeeds", async () => {
    const id = await inrBill(acc, { amountMinor: "50000", gstMinor: "0", itcEligible: false });
    const results = await Promise.all([
      pay(acc, id, { amountMinor: "30000" }),
      pay(acc, id, { amountMinor: "30000" }),
      pay(acc, id, { amountMinor: "30000" }),
    ]);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 422).map(ruleOf)).toEqual([
      "exceeds_outstanding",
      "exceeds_outstanding",
    ]);
    expect((await detail(id)).settledMinor).toBe("30000");
  });

  it("a replay with the same key and body answers 200 with the bill; another body is 409", async () => {
    const id = await inrBill(acc);
    const key = randomUUID();
    const first = await pay(acc, id, { idempotencyKey: key, amountMinor: "1000" });
    expect(first.status).toBe(201);
    const replay = await pay(acc, id, { idempotencyKey: key, amountMinor: "1000" });
    expect(replay.status).toBe(200);
    expect(replay.body.payments).toHaveLength(1);
    const conflict = await pay(acc, id, { idempotencyKey: key, amountMinor: "2000" });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe("IDEMPOTENCY_CONFLICT");
    const elsewhere = await inrBill(acc);
    const otherBill = await pay(acc, elsewhere, { idempotencyKey: key, amountMinor: "1000" });
    expect(otherBill.status).toBe(409);
  });

  it("concurrent duplicates of one submit create exactly one payment", async () => {
    const id = await inrBill(acc);
    const key = randomUUID();
    const body = { idempotencyKey: key, amountMinor: "5000" };
    const results = await Promise.all([pay(acc, id, body), pay(acc, id, body), pay(acc, id, body)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    expect((await detail(id)).payments).toHaveLength(1);
    const rows = await ctx.prisma.supplierPayment.count({
      where: { organizationId: ctx.orgA, idempotencyKey: key },
    });
    expect(rows).toBe(1);
  });

  it("a payment dated after today (Asia/Kolkata) is 422 payment_in_future", async () => {
    const id = await inrBill(acc);
    const r = await pay(acc, id, { paidOn: kolkataDate(1) });
    expect(ruleOf(r)).toBe("payment_in_future");
  });

  it("INR bills refuse an INR amount; foreign bills require it; TDS is refused on foreign bills", async () => {
    const inr = await inrBill(acc);
    expect(ruleOf(await pay(acc, inr, { inrPaise: "900" }))).toBe("inr_amount_not_allowed");
    const thb = (
      await newBill(acc, {
        currency: "THB",
        amountMinor: "50000",
        gstMinor: undefined,
        itcEligible: false,
      })
    ).body.id as string;
    expect(ruleOf(await pay(acc, thb, {}))).toBe("inr_amount_required");
    expect(ruleOf(await pay(acc, thb, { inrPaise: "14000", tdsMinor: "100" }))).toBe(
      "tds_not_allowed",
    );
    const ok = await pay(acc, thb, { amountMinor: "20000", inrPaise: "14000" });
    expect(ok.status).toBe(201);
    expect(ok.body.status).toBe("PARTIALLY_PAID");
    expect(ok.body.payments[0]).toMatchObject({ amountMinor: "20000", inrPaise: "14000" });
  });

  it("a reversal restores the outstanding amount, once, with its reason", async () => {
    const id = await inrBill(acc, { amountMinor: "100000", gstMinor: "0", itcEligible: false });
    const paid = await pay(acc, id, { amountMinor: "100000" });
    const paymentId = paid.body.payments[0].id as string;
    const r = await reverse(acc, paymentId, "Paid twice by mistake");
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("UNPAID");
    expect(r.body.outstandingMinor).toBe("100000");
    expect(r.body.payments[0].reversal).toMatchObject({ reason: "Paid twice by mistake" });
    expect(r.body.payments[0].canReverse).toBe(false);
    const again = await reverse(acc, paymentId);
    expect(again.status).toBe(422);
    expect(ruleOf(again)).toBe("already_reversed");
  });
});

describe("cancellation", () => {
  it("a bill with a payment cannot be cancelled; after the full reversal it can, once", async () => {
    const id = await inrBill(acc);
    const p = await pay(acc, id, { amountMinor: "1000" });
    const refused = await cancel(acc, id);
    expect(refused.status).toBe(422);
    expect(ruleOf(refused)).toBe("bill_has_payments");
    await reverse(acc, p.body.payments[0].id as string);
    const done = await cancel(acc, id, "Wrong supplier invoice");
    expect(done.status).toBe(200);
    expect(done.body.status).toBe("CANCELLED");
    expect(done.body.cancellationReason).toBe("Wrong supplier invoice");
    expect(done.body.allowedActions).toEqual([]);
    expect(ruleOf(await cancel(acc, id))).toBe("bill_cancelled");
    expect(ruleOf(await pay(acc, id, {}))).toBe("bill_cancelled");
  });
});

describe("record scope and organisation", () => {
  it("own scope: another employee's bill is 404 for every route, and not listed", async () => {
    const id = await inrBill(accOwnA);
    expect((await get(accOwnA, id)).status).toBe(200);
    expect((await get(accOwnB, id)).status).toBe(404);
    expect((await pay(accOwnB, id, {})).status).toBe(404);
    expect((await cancel(accOwnB, id)).status).toBe(404);
    const list = await call(accOwnB, "get", `${SB}?supplierId=${hotelSupA}&pageSize=100`);
    expect((list.body.items as { id: string }[]).some((x) => x.id === id)).toBe(false);
    const mine = await call(accOwnA, "get", `${SB}?pageSize=100`);
    expect((mine.body.items as { id: string }[]).some((x) => x.id === id)).toBe(true);
    expect((await get(acc, id)).status).toBe(200);
  });

  it("department scope sees the bills of its department only", async () => {
    const own = await inrBill(accOwnA);
    const sales = await inrBill(salesFin);
    expect((await get(accDept, own)).status).toBe(200);
    expect((await get(accDept, sales)).status).toBe(404);
    expect((await get(salesFin, sales)).status).toBe(200);
    expect((await get(salesFin, own)).status).toBe(404);
  });

  it("the bill's owner department is the creator's primary department at creation", async () => {
    const id = await inrBill(accOwnA);
    const row = await ctx.prisma.supplierBill.findUniqueOrThrow({
      where: { id },
      select: { createdById: true, ownerDepartmentId: true },
    });
    expect(row.createdById).toBe(accOwnAId);
    const dept = await ctx.prisma.department.findFirstOrThrow({
      where: { organizationId: ctx.orgA, code: "ACCOUNTS" },
      select: { id: true },
    });
    expect(row.ownerDepartmentId).toBe(dept.id);
  });

  it("another organisation's finance user gets 404 on bills and payments of this organisation", async () => {
    const id = await inrBill(acc);
    const p = await pay(acc, id, { amountMinor: "100" });
    expect((await get(orgBFin, id)).status).toBe(404);
    expect((await pay(orgBFin, id, {})).status).toBe(404);
    expect((await cancel(orgBFin, id)).status).toBe(404);
    expect((await reverse(orgBFin, p.body.payments[0].id as string)).status).toBe(404);
  });

  it("a missing bill and a missing payment are the same 404", async () => {
    const missing = await get(acc, randomUUID());
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe("NOT_FOUND");
    expect((await reverse(acc, randomUUID())).status).toBe(404);
  });
});

describe("sensitive.supplier_payments and the finance keys", () => {
  it("every route answers 403 naming the sensitive key without it, even with every finance key", async () => {
    const id = await inrBill(acc);
    const paymentId = (await pay(acc, id, { amountMinor: "100" })).body.payments[0].id as string;
    const cases: [string, () => Promise<Res>][] = [
      ["GET /supplier-bills", () => call(noSens, "get", SB)],
      ["POST /supplier-bills", () => newBill(noSens, { supplierId: hotelSupA })],
      ["GET /supplier-bills/:id", () => get(noSens, id)],
      ["POST /supplier-bills/:id/cancel", () => cancel(noSens, id)],
      ["POST /supplier-bills/:id/payments", () => pay(noSens, id, {})],
      ["POST /supplier-payments/:id/reverse", () => reverse(noSens, paymentId)],
    ];
    for (const [label, run] of cases) {
      const res = await run();
      expect(res.status, label).toBe(403);
      expect(res.body.requiredPermission, label).toBe(SENSITIVE);
    }
  });

  it("a finance.view holder reads but cannot write (the guard answers 403 naming the key)", async () => {
    const id = await inrBill(acc);
    const read = await get(finView, id);
    expect(read.status).toBe(200);
    expect(read.body.allowedActions).toEqual([]);
    const write = await pay(finView, id, {});
    expect(write.status).toBe(403);
    expect(write.body.requiredPermission).toBe("finance.create");
  });
});

describe("list, filters and overdue", () => {
  it("overdue is due before today and unpaid; a paid or cancelled bill is never overdue", async () => {
    const late = await inrBill(acc, { dueDate: kolkataDate(-3) });
    const lateView = await detail(late);
    expect(lateView.overdue).toBe(true);
    const paidLate = await inrBill(acc, {
      dueDate: kolkataDate(-3),
      gstMinor: "0",
      itcEligible: false,
    });
    await pay(acc, paidLate, { amountMinor: "100000" });
    expect((await detail(paidLate)).overdue).toBe(false);
    const onTime = await inrBill(acc, { dueDate: kolkataDate(0) });
    expect((await detail(onTime)).overdue).toBe(false);
  });

  it("filters by status, overdue, supplier and booking; orders newest bill date first and pages", async () => {
    const supplier = await ctx.owner.post(`${API}/hotel-suppliers`, {
      category: "HOTEL",
      name: `Fin8 list ${randomUUID().slice(0, 6)}`,
    });
    const sid = supplier.body.id as string;
    const older = await inrBill(acc, {
      supplierId: sid,
      billDate: kolkataDate(-40),
      dueDate: kolkataDate(-20),
    });
    const newer = await inrBill(acc, {
      supplierId: sid,
      billDate: kolkataDate(-5),
      dueDate: kolkataDate(-1),
    });
    const paid = await inrBill(acc, {
      supplierId: sid,
      billDate: kolkataDate(-6),
      gstMinor: "0",
      itcEligible: false,
    });
    await pay(acc, paid, { amountMinor: "100000" });

    const all = await call(acc, "get", `${SB}?supplierId=${sid}`);
    expect(all.status).toBe(200);
    const ids = (all.body.items as { id: string }[]).map((x) => x.id);
    expect(ids).toEqual([newer, paid, older]);
    expect(all.body.total).toBe(3);

    const overdue = await call(acc, "get", `${SB}?supplierId=${sid}&overdue=true`);
    expect((overdue.body.items as { id: string }[]).map((x) => x.id)).toEqual([newer, older]);

    const status = await call(acc, "get", `${SB}?supplierId=${sid}&status=PAID`);
    expect((status.body.items as { id: string }[]).map((x) => x.id)).toEqual([paid]);

    const page = await call(acc, "get", `${SB}?supplierId=${sid}&page=2&pageSize=2`);
    expect(page.body.items).toHaveLength(1);
    expect(page.body.page).toBe(2);
    expect(page.body.pageSize).toBe(2);

    const byBooking = await call(acc, "get", `${SB}?bookingId=${bookingA}`);
    expect(byBooking.status).toBe(200);
    expect(byBooking.body.items.every((x: { booking: unknown }) => x.booking !== null)).toBe(true);
  });
});

describe("database rules: append-only ledger and the bill's immutability", () => {
  it("payments and reversals cannot be updated, deleted or truncated", async () => {
    const id = await inrBill(acc);
    const paymentId = (await pay(acc, id, { amountMinor: "100" })).body.payments[0].id as string;
    await expect(
      ctx.prisma
        .$executeRaw`UPDATE "SupplierPayment" SET "amountMinor" = 1 WHERE "id" = ${paymentId}::uuid`,
    ).rejects.toThrow(/append-only/);
    await expect(
      ctx.prisma.$executeRaw`DELETE FROM "SupplierPayment" WHERE "id" = ${paymentId}::uuid`,
    ).rejects.toThrow(/append-only/);
    await reverse(acc, paymentId);
    await expect(ctx.prisma.$executeRaw`TRUNCATE "SupplierPaymentReversal"`).rejects.toThrow(
      /append-only/,
    );
    await expect(
      ctx.prisma
        .$executeRaw`UPDATE "SupplierPaymentReversal" SET "reason" = 'changed reason' WHERE "paymentId" = ${paymentId}::uuid`,
    ).rejects.toThrow(/append-only/);
    await expect(
      ctx.prisma
        .$executeRaw`DELETE FROM "SupplierPaymentReversal" WHERE "paymentId" = ${paymentId}::uuid`,
    ).rejects.toThrow(/append-only/);
  });

  it("a bill changes only by its cancellation, and never is deleted", async () => {
    const id = await inrBill(acc);
    await expect(
      ctx.prisma.$executeRaw`UPDATE "SupplierBill" SET "amountMinor" = 1 WHERE "id" = ${id}::uuid`,
    ).rejects.toThrow(/changes only by its cancellation/);
    await expect(
      ctx.prisma.$executeRaw`DELETE FROM "SupplierBill" WHERE "id" = ${id}::uuid`,
    ).rejects.toThrow(/cannot be deleted/);
  });

  it("the database refuses a cancellation while payments are settled (defence in depth)", async () => {
    const id = await inrBill(acc);
    await pay(acc, id, { amountMinor: "100" });
    await expect(
      ctx.prisma
        .$executeRaw`UPDATE "SupplierBill" SET "cancelledAt" = now(), "cancellationReason" = 'direct write', "cancelledById" = ${accOwnAId}::uuid WHERE "id" = ${id}::uuid`,
    ).rejects.toThrow(/settled payments/);
  });

  it("the database refuses a payment over the outstanding amount (defence in depth)", async () => {
    const id = await inrBill(acc, { amountMinor: "1000", gstMinor: "0", itcEligible: false });
    const org = ctx.orgA;
    await expect(
      ctx.prisma
        .$executeRaw`INSERT INTO "SupplierPayment" ("id", "organizationId", "billId", "idempotencyKey", "amountMinor", "tdsMinor", "paidOn", "method", "reference", "requestHash", "recordedById")
        VALUES (${randomUUID()}::uuid, ${org}::uuid, ${id}::uuid, ${randomUUID()}::uuid, 2000, 0, '2026-01-01', 'CASH', 'direct', ${"a".repeat(64)}, ${accOwnAId}::uuid)`,
    ).rejects.toThrow(/outstanding amount/);
  });

  it("the database refuses a bill service of another booking", async () => {
    await expect(
      ctx.prisma
        .$executeRaw`INSERT INTO "SupplierBill" ("id", "organizationId", "supplierId", "billNo", "billNoNormalised", "billDate", "currency", "amountMinor", "gstMinor", "bookingId", "bookingServiceId", "createdById")
        VALUES (${randomUUID()}::uuid, ${ctx.orgA}::uuid, ${hotelSupA}::uuid, 'X-1', 'x-1', '2026-01-01', 'THB', 100, NULL, ${bookingA}::uuid, ${serviceB}::uuid, ${accOwnAId}::uuid)`,
    ).rejects.toThrow(/belongs to the bill booking/);
  });
});

describe("audit", () => {
  it("writes SUPPLIER_BILL_CREATED, SUPPLIER_PAYMENT_RECORDED, SUPPLIER_PAYMENT_REVERSED and SUPPLIER_BILL_CANCELLED", async () => {
    const created = await newBill(acc, {
      billNo: "AUDIT-1",
      amountMinor: "80000",
      gstMinor: "1000",
    });
    const id = created.body.id as string;
    const p = await pay(acc, id, { amountMinor: "70000", tdsMinor: "1000", notes: undefined });
    const paymentId = p.body.payments[0].id as string;
    await reverse(acc, paymentId, "Audit reversal reason");
    await cancel(acc, id, "Audit cancellation reason");

    const rows = await ctx.prisma.auditLog.findMany({
      where: { organizationId: ctx.orgA, entityId: { in: [id, paymentId] } },
      orderBy: { at: "asc" },
    });
    const actions = rows.map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "SUPPLIER_BILL_CREATED",
        "SUPPLIER_PAYMENT_RECORDED",
        "SUPPLIER_PAYMENT_REVERSED",
        "SUPPLIER_BILL_CANCELLED",
      ]),
    );
    const createdRow = rows.find((r) => r.action === "SUPPLIER_BILL_CREATED");
    expect(createdRow?.after).toMatchObject({
      billNo: "AUDIT-1",
      supplierId: hotelSupA,
      currency: "INR",
      amountMinor: "80000",
      gstMinor: "1000",
    });
    const recorded = rows.find((r) => r.action === "SUPPLIER_PAYMENT_RECORDED");
    expect(recorded?.after).toMatchObject({
      amountMinor: "70000",
      tdsMinor: "1000",
      inrPaise: null,
      method: "BANK_TRANSFER",
    });
    expect(rows.find((r) => r.action === "SUPPLIER_PAYMENT_REVERSED")?.reason).toBe(
      "Audit reversal reason",
    );
    expect(rows.find((r) => r.action === "SUPPLIER_BILL_CANCELLED")?.reason).toBe(
      "Audit cancellation reason",
    );
  });
});
