/**
 * FIN-005-BE accountant exports (D-093) on PostgreSQL through the real API (own database per run). A month of real
 * records (June 2026): two invoices with a partial credit note, one more invoice and boundary invoices, received
 * payments, a pending payment that never clears, a refund, a reversal, an INR bill with GST, a THB bill, a cancelled
 * bill, supplier payments with TDS and a reversal, and another organisation's bill. Covers the exact CSV rows of the
 * four registers, the date boundaries (inclusive), drafts, negative rows, the record scopes (own, department, all),
 * the cross-organisation exclusion, the sensitive key and finance.export matrix (AC-22), the 366-day range, the
 * 422 limit, the headers and the audit rows.
 *
 * Reversal and refund dates that the API stamps with "now" (the recording instant) are moved to June with a
 * test-only UPDATE under the replica role, as the GST registration spec does; nothing else in the rows is changed.
 */
import { randomUUID } from "node:crypto";
import { FINANCE_EXPORT_COLUMNS, FINANCE_REGISTERS, type FinanceRegister } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEmployee, login } from "./support/fixtures";
import { API, call, g, setupCrm3, type Crm3Context } from "./support/crm4";
import { rawQuery } from "./support/db";
import {
  approverGrants,
  B,
  costGrants,
  COST_KEYS,
  type Fixture,
  freshBooking,
  hotelRecord,
  salesGrants,
  vehicleRecord,
} from "./support/fin1";
import type { Browser } from "./support/http";

const REASON = "FIN-005 test reason";
const EXP = `${API}/finance/exports`;
const REG = `${API}/gst-registrations`;
const INV = `${API}/invoices`;
const SB = `${API}/supplier-bills`;
const SP = `${API}/supplier-payments`;
const PAY = `${API}/payments`;
const GSTIN = "07ABCDE1234F1Z5";
const ADDRESS = {
  line1: "12 MG Road",
  line2: "Near the station",
  city: "Panaji",
  pincode: "403001",
};
const FROM = "2026-06-01";
const TO = "2026-06-30";
const RANGE = `?from=${FROM}&to=${TO}`;
const SALES_KEY = "sensitive.customer_payments";
const SUPPLIER_KEY = "sensitive.supplier_payments";

let ctx: Crm3Context;
let f: Fixture;
/** finance.view, finance.export at scope all, both sensitive keys (the accounts user of the month). */
let acc: Browser;
/** finance view all, export own (accounts department): sees none of the sales owner's invoices. */
let exportOwn: Browser;
let ownAcc: Browser;
let ownAccId = "";
/** Sales department: view and export at scope department (sees the sales bookings, not the bills of accounts). */
let salesDept: Browser;
/** Every finance key at scope all, but no finance.export. */
let noExport: Browser;
/** finance.export at scope all, without any sensitive key. */
let noSens: Browser;
/** finance view and export at scope all with the customer key only. */
let onlyCust: Browser;
/** finance view and export at scope all with the supplier key only. */
let onlySupp: Browser;
/** A finance user of organisation B with every key (foreign-organisation checks). */
let orgBFin: Browser;

type Booking = { bookingId: string; number: string };
const bk: Record<string, Booking> = {};
const inv: Record<string, { id: string; number: string }> = {};
const pay: Record<string, { id: string }> = {};
const bill: Record<string, { id: string; number: string }> = {};
let hotelSupplierId = "";

/** Money in rupees with two decimals, from integer paise (independent of the implementation's helper). */
function rupees(paise: bigint): string {
  const sign = paise < 0n ? "-" : "";
  const abs = (paise < 0n ? -paise : paise).toString().padStart(3, "0");
  return `${sign}${abs.slice(0, -2)}.${abs.slice(-2)}`;
}

/** An amount cell as csv.ts writes it: a plain decimal, negative or not, is left as a number (D-093). */
const cellOf = (amount: string): string => amount;

/** RFC 4180 rows of a CSV body (the BOM and CRLF removed; quoted cells unquoted). */
function parseCsv(text: string): string[][] {
  const body = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i] as string;
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" && body[i + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i++;
    } else cell += ch;
  }
  expect(cell, "the file ends with CRLF").toBe("");
  return rows;
}

/** The data rows of an export (header removed). */
function dataRows(text: string): string[][] {
  return parseCsv(text).slice(1);
}

/** Test-only: changes a row past its immutability trigger (replica role, one transaction). */
async function tamper(sql: string): Promise<void> {
  await ctx.prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);
    await tx.$executeRawUnsafe(sql);
  });
}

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

const FIN_VIEW_CREATE_APPROVE_EXPORT = (scope: "all" | "own" | "department") => [
  g("finance", "view", scope),
  g("finance", "create", scope),
  g("finance", "approve", scope),
  g("finance", "export", scope),
];

async function confirm(bookingId: string): Promise<void> {
  const r = await call(ctx.owner, "post", `${B}/${bookingId}/status`, {
    expectedVersion: 1,
    to: "CONFIRMED",
  });
  if (r.status !== 200) throw new Error(`confirm failed ${r.status} ${JSON.stringify(r.body)}`);
}

async function issue(
  bookingId: string,
  invoiceDate: string,
): Promise<{ id: string; number: string }> {
  const r = await call(acc, "post", `${B}/${bookingId}/invoices`, {
    idempotencyKey: randomUUID(),
    invoiceDate,
  });
  if (r.status !== 201) throw new Error(`issue failed ${r.status} ${JSON.stringify(r.body)}`);
  return { id: r.body.id as string, number: r.body.number as string };
}

async function recordPayment(
  bookingId: string,
  body: Record<string, unknown>,
): Promise<{ id: string }> {
  const r = await call(acc, "post", `${B}/${bookingId}/payments`, {
    idempotencyKey: randomUUID(),
    method: "UPI",
    status: "RECEIVED",
    ...body,
  });
  if (r.status !== 201) throw new Error(`payment failed ${r.status} ${JSON.stringify(r.body)}`);
  return { id: r.body.id as string };
}

async function receiptNumberOf(paymentId: string): Promise<string> {
  const p = await ctx.prisma.customerPayment.findUniqueOrThrow({
    where: { id: paymentId },
    select: { receiptNumber: true },
  });
  if (p.receiptNumber === null) throw new Error("no receipt number");
  return p.receiptNumber;
}

async function recordBill(
  b: Browser,
  body: Record<string, unknown>,
): Promise<{ id: string; number: string }> {
  const r = await call(b, "post", SB, {
    supplierId: hotelSupplierId,
    currency: "INR",
    itcEligible: false,
    gstMinor: "0",
    ...body,
  });
  if (r.status !== 201) throw new Error(`bill failed ${r.status} ${JSON.stringify(r.body)}`);
  return { id: r.body.id as string, number: body.billNo as string };
}

async function paySupplier(billId: string, body: Record<string, unknown>): Promise<void> {
  const r = await call(acc, "post", `${SB}/${billId}/payments`, {
    idempotencyKey: randomUUID(),
    tdsMinor: "0",
    method: "BANK_TRANSFER",
    ...body,
  });
  if (r.status !== 201)
    throw new Error(`supplier payment failed ${r.status} ${JSON.stringify(r.body)}`);
}

async function supplierPaymentIdOf(reference: string): Promise<string> {
  const p = await ctx.prisma.supplierPayment.findFirstOrThrow({
    where: { organizationId: ctx.orgA, reference },
    select: { id: true },
  });
  return p.id;
}

async function exportOf(b: Browser, register: FinanceRegister, query = RANGE) {
  return call(b, "get", `${EXP}/${register}${query}`);
}

/** The audit rows of the FINANCE_EXPORTED action, oldest first. */
async function exportAudits() {
  return ctx.prisma.auditLog.findMany({
    where: { organizationId: ctx.orgA, action: "FINANCE_EXPORTED" },
    orderBy: [{ at: "asc" }, { id: "asc" }],
  });
}

beforeAll(async () => {
  ctx = await setupCrm3({ SALES: salesGrants, APPROVER: approverGrants });
  const costs = await person("fin5-costs@ghar.test", "SALES", costGrants, [...COST_KEYS]);
  acc = await person(
    "fin5-acc@ghar.test",
    "ACCOUNTS",
    [
      g("bookings", "view", "all"),
      g("customers", "view", "all"),
      ...FIN_VIEW_CREATE_APPROVE_EXPORT("all"),
      g("finance", "edit", "all"),
    ],
    [SALES_KEY, SUPPLIER_KEY],
  );
  exportOwn = await person(
    "fin5-export-own@ghar.test",
    "ACCOUNTS",
    [g("finance", "view", "all"), g("finance", "export", "own")],
    [SALES_KEY, SUPPLIER_KEY],
  );
  ownAcc = await person(
    "fin5-own@ghar.test",
    "ACCOUNTS",
    [g("finance", "view", "own"), g("finance", "create", "own"), g("finance", "export", "own")],
    [SALES_KEY, SUPPLIER_KEY],
  );
  ownAccId = (
    await ctx.prisma.employee.findFirstOrThrow({
      where: { organizationId: ctx.orgA, name: "fin5-own" },
      select: { id: true },
    })
  ).id;
  salesDept = await person(
    "fin5-sales-dept@ghar.test",
    "SALES",
    [g("finance", "view", "department"), g("finance", "export", "department")],
    [SALES_KEY, SUPPLIER_KEY],
  );
  noExport = await person(
    "fin5-noexport@ghar.test",
    "ACCOUNTS",
    [g("finance", "view", "all"), g("finance", "create", "all"), g("finance", "approve", "all")],
    [SALES_KEY, SUPPLIER_KEY],
  );
  noSens = await person(
    "fin5-nosens@ghar.test",
    "ACCOUNTS",
    [g("finance", "view", "all"), g("finance", "export", "all")],
    [],
  );
  onlyCust = await person(
    "fin5-onlycust@ghar.test",
    "ACCOUNTS",
    [g("finance", "view", "all"), g("finance", "export", "all")],
    [SALES_KEY],
  );
  onlySupp = await person(
    "fin5-onlysupp@ghar.test",
    "ACCOUNTS",
    [g("finance", "view", "all"), g("finance", "export", "all")],
    [SUPPLIER_KEY],
  );

  await createEmployee(ctx.prisma, ctx.orgB, {
    email: "fin5-orgb@ghar-b.test",
    name: "Org B finance",
    departmentCode: "ACCOUNTS",
    grants: [
      g("finance", "view", "all"),
      g("finance", "export", "all"),
      g("finance", "create", "all"),
    ],
    sensitive: [SALES_KEY, SUPPLIER_KEY] as never,
  });
  orgBFin = await login(ctx.app, "fin5-orgb@ghar-b.test");

  // Org B: one supplier, one June bill and one June payment (plain inserts: a foreign fixture, no API path needed).
  const orgBEmployee = await ctx.prisma.employee.findFirstOrThrow({
    where: { organizationId: ctx.orgB, name: "Org B finance" },
    select: { id: true, primaryDepartmentId: true },
  });
  const orgBSupplierId = randomUUID();
  const orgBBillId = randomUUID();
  await ctx.prisma.$executeRawUnsafe(
    `INSERT INTO "Supplier" ("id", "organizationId", "category", "name", "ownerId", "createdById", "updatedAt")
     VALUES ($1::uuid, $2::uuid, 'HOTEL', 'Org B supplier', $3::uuid, $3::uuid, now())`,
    orgBSupplierId,
    ctx.orgB,
    orgBEmployee.id,
  );
  await ctx.prisma.$executeRawUnsafe(
    `INSERT INTO "SupplierBill" ("id", "organizationId", "supplierId", "billNo", "billNoNormalised", "billDate",
       "currency", "amountMinor", "gstMinor", "itcEligible", "createdById", "ownerDepartmentId")
     VALUES ($1::uuid, $2::uuid, $3::uuid, 'OB-JUN-1', 'ob-jun-1', '2026-06-10', 'INR', 50000, 0, false, $4::uuid, $5::uuid)`,
    orgBBillId,
    ctx.orgB,
    orgBSupplierId,
    orgBEmployee.id,
    orgBEmployee.primaryDepartmentId,
  );
  await ctx.prisma.$executeRawUnsafe(
    `INSERT INTO "SupplierPayment" ("id", "organizationId", "billId", "idempotencyKey", "amountMinor", "tdsMinor",
       "paidOn", "method", "reference", "requestHash", "recordedById")
     VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, 10000, 0, '2026-06-12', 'BANK_TRANSFER', 'ORG-B-UTR', $4, $5::uuid)`,
    ctx.orgB,
    orgBBillId,
    randomUUID(),
    "0".repeat(64),
    orgBEmployee.id,
  );

  // GST registration of the seller and its address (as the FIN-004 spec sets them up).
  const reg = await ctx.owner.post(REG, {
    gstin: GSTIN,
    stateCode: "07",
    registrationType: "REGULAR",
    effectiveFrom: "2025-04-01",
    isDefault: true,
    reason: REASON,
  });
  if (reg.status !== 201) throw new Error(`gst failed ${reg.status} ${JSON.stringify(reg.body)}`);
  const addr = await ctx.owner.put(`${REG}/${reg.body.id as string}/address`, {
    address: ADDRESS,
    reason: REASON,
  });
  if (addr.status !== 200) throw new Error(`address failed ${addr.status}`);

  const hotelId = await hotelRecord(ctx);
  const vehicleId = await vehicleRecord(ctx);
  const hotel = await ctx.prisma.hotel.findUniqueOrThrow({
    where: { id: hotelId },
    select: { supplierId: true },
  });
  hotelSupplierId = hotel.supplierId;
  f = {
    ctx,
    sales: ctx.browsers.SALES as Browser,
    costs,
    approver: ctx.browsers.APPROVER as Browser,
    hotelId,
    vehicleId,
  };

  // Six bookings: four invoiced inside the month (two of them on the boundaries), one on each side outside it.
  const keys = ["bFrom", "inv1", "inv2", "bTo", "bBefore", "bAfter"] as const;
  for (const key of keys) {
    const b = await freshBooking(f, `Fin5 ${key} customer`);
    bk[key] = { bookingId: b.bookingId, number: b.number };
    await confirm(b.bookingId);
  }
  const bkOf = (key: string): string => (bk[key] as Booking).bookingId;

  inv.bFrom = await issue(bkOf("bFrom"), "2026-06-01");
  inv.inv1 = await issue(bkOf("inv1"), "2026-06-03");
  inv.inv2 = await issue(bkOf("inv2"), "2026-06-20");
  inv.bTo = await issue(bkOf("bTo"), "2026-06-30");
  inv.bBefore = await issue(bkOf("bBefore"), "2026-05-31");
  inv.bAfter = await issue(bkOf("bAfter"), "2026-07-01");

  // Partial credit note on the first invoice (1,000.00 incl. GST).
  const cn = await call(acc, "post", `${INV}/${inv.inv1.id}/credit-notes`, {
    idempotencyKey: randomUUID(),
    kind: "PARTIAL",
    amountPaise: "100000",
    noteDate: "2026-06-10",
    reason: REASON,
  });
  if (cn.status !== 201)
    throw new Error(`credit note failed ${cn.status} ${JSON.stringify(cn.body)}`);

  // Customer money. RA: received, refunded 1,000.00 on 12 June. RC: received then reversed (recorded on 18 June).
  // RB: pending, confirmed on 25 June. RD: pending and never confirmed. Boundary receipts on the first and last day.
  pay.RA = await recordPayment(bkOf("inv1"), {
    amountPaise: "500000",
    paidOn: "2026-06-05",
    reference: "UPI-RA",
  });
  const refund = await call(acc, "post", `${PAY}/${pay.RA.id}/refunds`, {
    kind: "REFUND",
    idempotencyKey: randomUUID(),
    amountPaise: "100000",
    method: "BANK_TRANSFER",
    returnedOn: "2026-06-12",
    reference: "REF-RA",
    reason: REASON,
  });
  if (refund.status !== 201)
    throw new Error(`refund failed ${refund.status} ${JSON.stringify(refund.body)}`);

  pay.RB = await recordPayment(bkOf("inv2"), {
    amountPaise: "300000",
    method: "CHEQUE",
    status: "PENDING",
    paidOn: "2026-06-15",
    reference: "CHQ-RB",
  });
  const confirmed = await call(acc, "post", `${PAY}/${pay.RB.id}/confirm`, {
    receivedOn: "2026-06-25",
  });
  if (confirmed.status !== 200) throw new Error(`confirm payment failed ${confirmed.status}`);

  pay.RC = await recordPayment(bkOf("inv2"), {
    amountPaise: "200000",
    paidOn: "2026-06-18",
    reference: "UPI-RC",
  });
  const reversal = await call(acc, "post", `${PAY}/${pay.RC.id}/refunds`, {
    kind: "REVERSAL",
    idempotencyKey: randomUUID(),
    reason: REASON,
  });
  if (reversal.status !== 201)
    throw new Error(`reversal failed ${reversal.status} ${JSON.stringify(reversal.body)}`);
  const reversalId = await ctx.prisma.customerPaymentReturn.findFirstOrThrow({
    where: { organizationId: ctx.orgA, paymentId: pay.RC.id, kind: "REVERSAL" },
    select: { id: true },
  });
  await tamper(
    `UPDATE "CustomerPaymentReturn" SET "recordedAt" = '2026-06-18T10:00:00+05:30' WHERE "id" = '${reversalId.id}'`,
  );

  await recordPayment(bkOf("inv2"), {
    amountPaise: "100000",
    method: "CASH",
    status: "PENDING",
    paidOn: "2026-06-16",
    reference: "CASH-RD",
  });
  pay.RE = await recordPayment(bkOf("bFrom"), {
    amountPaise: "10000",
    paidOn: "2026-06-01",
    reference: "UPI-RE",
  });
  pay.RF = await recordPayment(bkOf("bTo"), {
    amountPaise: "20000",
    paidOn: "2026-06-30",
    reference: "UPI-RF",
  });
  await recordPayment(bkOf("bBefore"), {
    amountPaise: "30000",
    paidOn: "2026-05-31",
    reference: "UPI-RG",
  });
  await recordPayment(bkOf("bAfter"), {
    amountPaise: "40000",
    paidOn: "2026-07-01",
    reference: "UPI-RH",
  });

  // Bills. INR1: GST 180.00, ITC, linked to the first booking; two payments with TDS, the second reversed.
  bill.before = await recordBill(acc, {
    billNo: "BEF-JUN-1",
    billDate: "2026-05-31",
    amountMinor: "10000",
  });
  bill.from = await recordBill(acc, {
    billNo: "BF-JUN-1",
    billDate: "2026-06-01",
    amountMinor: "10000",
  });
  bill.inr1 = await recordBill(acc, {
    billNo: "INR-JUN-1",
    billDate: "2026-06-08",
    dueDate: "2026-06-20",
    amountMinor: "118000",
    gstMinor: "18000",
    itcEligible: true,
    bookingId: bk.inv1?.bookingId,
  });
  bill.thb1 = await recordBill(acc, {
    billNo: "THB-JUN-1",
    billDate: "2026-06-12",
    currency: "THB",
    amountMinor: "50000",
    gstMinor: undefined,
  });
  bill.own = await recordBill(ownAcc, {
    billNo: "OWN-JUN-1",
    billDate: "2026-06-15",
    amountMinor: "20000",
    gstMinor: "0",
  });
  bill.canc = await recordBill(acc, {
    billNo: "CANC-JUN-1",
    billDate: "2026-06-22",
    amountMinor: "50000",
    gstMinor: "0",
  });
  const cancelled = await call(acc, "post", `${SB}/${bill.canc.id}/cancel`, {
    reason: "Entered in error",
  });
  if (cancelled.status !== 200) throw new Error(`cancel failed ${cancelled.status}`);
  bill.to = await recordBill(acc, {
    billNo: "BT-JUN-1",
    billDate: "2026-06-30",
    amountMinor: "10000",
    gstMinor: "0",
  });
  bill.after = await recordBill(acc, {
    billNo: "BA-JUL-1",
    billDate: "2026-07-01",
    amountMinor: "10000",
    gstMinor: "0",
  });

  await paySupplier(bill.inr1.id, {
    amountMinor: "100000",
    tdsMinor: "2000",
    paidOn: "2026-06-10",
    reference: "UTR-S1",
  });
  await paySupplier(bill.inr1.id, {
    amountMinor: "10000",
    paidOn: "2026-06-14",
    reference: "UTR-S2",
  });
  const s2 = await supplierPaymentIdOf("UTR-S2");
  const reversedS2 = await call(acc, "post", `${SP}/${s2}/reverse`, {
    reason: "Entered against the wrong bill",
  });
  if (reversedS2.status !== 200) throw new Error(`reverse failed ${reversedS2.status}`);
  await tamper(
    `UPDATE "SupplierPaymentReversal" SET "reversedAt" = '2026-06-17T10:00:00+05:30' WHERE "paymentId" = '${s2}'`,
  );
  await paySupplier(bill.thb1.id, {
    amountMinor: "20000",
    inrPaise: "540000",
    paidOn: "2026-06-13",
    reference: "UTR-T1",
  });
  await paySupplier(bill.to.id, { amountMinor: "1000", paidOn: "2026-06-30", reference: "UTR-BT" });
  await paySupplier(bill.after.id, {
    amountMinor: "1000",
    paidOn: "2026-07-01",
    reference: "UTR-BA",
  });
  await paySupplier(bill.before.id, {
    amountMinor: "1000",
    paidOn: "2026-05-31",
    reference: "UTR-BEF",
  });
}, 600_000);

afterAll(async () => {
  await ctx?.close();
});

// ---------------------------------------------------------------------------------------------------------------
describe("sales register", () => {
  it("answers the CSV with the contract's headers, BOM, CRLF and the header row", async () => {
    const res = await exportOf(acc, "sales-register");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(res.headers["content-disposition"]).toBe(
      'attachment; filename="sales-register-2026-06-01-to-2026-06-30.csv"',
    );
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.text.charCodeAt(0)).toBe(0xfeff);
    expect(res.text.endsWith("\r\n")).toBe(true);
    expect(parseCsv(res.text)[0]).toEqual([...FINANCE_EXPORT_COLUMNS["sales-register"]]);
  });

  it("lists every invoice and credit note of the month with the exact amounts (drafts marked, credit note negative)", async () => {
    const detail = async (id: string) => (await call(acc, "get", `${INV}/${id}`)).body;
    const sumOf = (rows: { component: string; amountPaise: string }[], component: string) =>
      rows.filter((t) => t.component === component).reduce((a, t) => a + BigInt(t.amountPaise), 0n);
    const expected: string[][] = [];
    for (const key of ["bFrom", "inv1", "inv2", "bTo"] as const) {
      const d = await detail((inv[key] as { id: string }).id);
      const tax = d.taxSummary as { component: string; amountPaise: string }[];
      const cgst = sumOf(tax, "CGST");
      const sgst = sumOf(tax, "SGST");
      expected.push([
        "INVOICE",
        d.number,
        d.invoiceDate,
        "true",
        "",
        d.booking.number,
        d.buyer.name,
        "",
        d.buyer.stateCode,
        d.placeOfSupplyStateCode,
        rupees(BigInt(d.totals.taxablePaise)),
        rupees(cgst),
        rupees(sgst),
        rupees(sumOf(tax, "IGST")),
        rupees(BigInt(d.totals.totalPaise)),
      ]);
      for (const note of d.creditNotes as {
        number: string;
        noteDate: string;
        totals: { taxablePaise: string; totalPaise: string };
        taxSummary: { component: string; amountPaise: string }[];
      }[]) {
        const ntax = note.taxSummary;
        expected.push([
          "CREDIT_NOTE",
          note.number,
          note.noteDate,
          "true",
          d.number,
          d.booking.number,
          d.buyer.name,
          "",
          d.buyer.stateCode,
          d.placeOfSupplyStateCode,
          cellOf(rupees(-BigInt(note.totals.taxablePaise))),
          cellOf(rupees(-sumOf(ntax, "CGST"))),
          cellOf(rupees(-sumOf(ntax, "SGST"))),
          cellOf(rupees(-sumOf(ntax, "IGST"))),
          cellOf(rupees(-BigInt(note.totals.totalPaise))),
        ]);
      }
    }
    // Date order (then number): the first invoice, the first invoice's credit note, the second invoice, the last one.
    const byDateThenNumber = (x: string[], y: string[]): number => {
      const [xd = "", xn = ""] = [x[2], x[1]];
      const [yd = "", yn = ""] = [y[2], y[1]];
      if (xd !== yd) return xd < yd ? -1 : 1;
      return xn < yn ? -1 : xn > yn ? 1 : 0;
    };
    expected.sort(byDateThenNumber);
    const rows = dataRows((await exportOf(acc, "sales-register")).text);
    expect(rows).toEqual(expected);
    expect(rows.map((r) => r[0])).toEqual([
      "INVOICE",
      "INVOICE",
      "CREDIT_NOTE",
      "INVOICE",
      "INVOICE",
    ]);
    const note = rows.find((r) => r[0] === "CREDIT_NOTE") as string[];
    expect(note[4]).toBe(inv.inv1?.number);
    expect(note[10]).toBe("-952.38");
    expect(note[14]).toBe("-1000.00");
  });

  it("applies the inclusive boundaries: the first and last day are in, the days either side are out", async () => {
    const text = (await exportOf(acc, "sales-register")).text;
    expect(text).toContain(inv.bFrom?.number as string);
    expect(text).toContain(inv.bTo?.number as string);
    expect(text).not.toContain(inv.bBefore?.number as string);
    expect(text).not.toContain(inv.bAfter?.number as string);
  });

  it("is bounded by the view and the export scopes: export own sees none of the sales owner's invoices", async () => {
    const rows = dataRows((await exportOf(exportOwn, "sales-register")).text);
    expect(rows).toEqual([]);
  });

  it("department scope reaches the sales department's invoices, the same rows as the accounts owner", async () => {
    const mine = dataRows((await exportOf(salesDept, "sales-register")).text);
    const all = dataRows((await exportOf(acc, "sales-register")).text);
    expect(mine).toEqual(all);
    expect(mine.length).toBeGreaterThan(0);
  });

  it("never shows another organisation's records (organisation B sees none of organisation A)", async () => {
    const rows = dataRows((await exportOf(orgBFin, "sales-register")).text);
    expect(rows).toEqual([]);
  });

  it("refuses a range of 367 days (400) and a range ending before it starts (400); 366 days is allowed", async () => {
    expect((await exportOf(acc, "sales-register", "?from=2026-01-01&to=2027-01-02")).status).toBe(
      400,
    );
    expect((await exportOf(acc, "sales-register", "?from=2026-06-30&to=2026-06-01")).status).toBe(
      400,
    );
    expect((await exportOf(acc, "sales-register", "?from=2026-06-01")).status).toBe(400);
    expect((await exportOf(acc, "sales-register", "?from=2026-01-01&to=2027-01-01")).status).toBe(
      200,
    );
  });
});

describe("receipts register", () => {
  it("lists received money by receipt date, refunds and reversals as negative rows, pending money never", async () => {
    const numRA = await receiptNumberOf(pay.RA?.id as string);
    const numRC = await receiptNumberOf(pay.RC?.id as string);
    const numRB = await receiptNumberOf(pay.RB?.id as string);
    const numRE = await receiptNumberOf(pay.RE?.id as string);
    const numRF = await receiptNumberOf(pay.RF?.id as string);
    const cust = (key: string) => `Fin5 ${key} customer`;
    const expected = [
      ["RECEIPT", numRE, "2026-06-01", bk.bFrom?.number, cust("bFrom"), "UPI", "UPI-RE", "100.00"],
      ["RECEIPT", numRA, "2026-06-05", bk.inv1?.number, cust("inv1"), "UPI", "UPI-RA", "5000.00"],
      [
        "REFUND",
        numRA,
        "2026-06-12",
        bk.inv1?.number,
        cust("inv1"),
        "BANK_TRANSFER",
        "REF-RA",
        "-1000.00",
      ],
      ["RECEIPT", numRC, "2026-06-18", bk.inv2?.number, cust("inv2"), "UPI", "UPI-RC", "2000.00"],
      ["REVERSAL", numRC, "2026-06-18", bk.inv2?.number, cust("inv2"), "UPI", "UPI-RC", "-2000.00"],
      [
        "RECEIPT",
        numRB,
        "2026-06-25",
        bk.inv2?.number,
        cust("inv2"),
        "CHEQUE",
        "CHQ-RB",
        "3000.00",
      ],
      ["RECEIPT", numRF, "2026-06-30", bk.bTo?.number, cust("bTo"), "UPI", "UPI-RF", "200.00"],
    ];
    const res = await exportOf(acc, "receipts-register");
    expect(res.status).toBe(200);
    expect(parseCsv(res.text)[0]).toEqual([...FINANCE_EXPORT_COLUMNS["receipts-register"]]);
    expect(dataRows(res.text)).toEqual(expected);
    expect(res.text).not.toContain("CASH-RD");
    expect(res.text).not.toContain("UPI-RG");
    expect(res.text).not.toContain("UPI-RH");
  });

  it("is refused without the customer payments key, and only by the supplier key on its own (403 naming the key)", async () => {
    const res = await exportOf(onlySupp, "receipts-register");
    expect(res.status).toBe(403);
    expect(res.body.requiredPermission).toBe(SALES_KEY);
    expect(String(res.headers["content-type"] ?? "")).not.toMatch(/text\/csv/);
  });
});

describe("purchase register", () => {
  it("lists the bills of the month as billed, the cancelled one included, with settled and outstanding amounts", async () => {
    const res = await exportOf(acc, "purchase-register");
    expect(res.status).toBe(200);
    expect(parseCsv(res.text)[0]).toEqual([...FINANCE_EXPORT_COLUMNS["purchase-register"]]);
    expect(dataRows(res.text)).toEqual([
      [
        "Fin Palm supplier",
        "HOTEL",
        "BF-JUN-1",
        "2026-06-01",
        "",
        "INR",
        "100.00",
        "0.00",
        "false",
        "UNPAID",
        "0.00",
        "100.00",
        "",
      ],
      [
        "Fin Palm supplier",
        "HOTEL",
        "INR-JUN-1",
        "2026-06-08",
        "2026-06-20",
        "INR",
        "1180.00",
        "180.00",
        "true",
        "PARTIALLY_PAID",
        "1020.00",
        "160.00",
        bk.inv1?.number,
      ],
      [
        "Fin Palm supplier",
        "HOTEL",
        "THB-JUN-1",
        "2026-06-12",
        "",
        "THB",
        "500.00",
        "",
        "false",
        "PARTIALLY_PAID",
        "200.00",
        "300.00",
        "",
      ],
      [
        "Fin Palm supplier",
        "HOTEL",
        "OWN-JUN-1",
        "2026-06-15",
        "",
        "INR",
        "200.00",
        "0.00",
        "false",
        "UNPAID",
        "0.00",
        "200.00",
        "",
      ],
      [
        "Fin Palm supplier",
        "HOTEL",
        "CANC-JUN-1",
        "2026-06-22",
        "",
        "INR",
        "500.00",
        "0.00",
        "false",
        "CANCELLED",
        "0.00",
        "0.00",
        "",
      ],
      [
        "Fin Palm supplier",
        "HOTEL",
        "BT-JUN-1",
        "2026-06-30",
        "",
        "INR",
        "100.00",
        "0.00",
        "false",
        "PARTIALLY_PAID",
        "10.00",
        "90.00",
        "",
      ],
    ]);
  });

  it("export own sees only the bills it created", async () => {
    const rows = dataRows((await exportOf(ownAcc, "purchase-register")).text);
    expect(rows.map((r) => r[2])).toEqual(["OWN-JUN-1"]);
    expect(ownAccId).not.toBe("");
  });

  it("is refused without the supplier payments key (403 naming it), with the customer key only", async () => {
    const res = await exportOf(onlyCust, "purchase-register");
    expect(res.status).toBe(403);
    expect(res.body.requiredPermission).toBe(SUPPLIER_KEY);
  });

  it("excludes another organisation's bill", async () => {
    expect((await exportOf(acc, "purchase-register")).text).not.toContain("OB-JUN-1");
    expect((await exportOf(orgBFin, "purchase-register")).text).not.toContain("INR-JUN-1");
    expect(dataRows((await exportOf(orgBFin, "purchase-register")).text).map((r) => r[2])).toEqual([
      "OB-JUN-1",
    ]);
  });
});

describe("supplier payments register", () => {
  it("lists payments by paid day and reversals as negative rows, with TDS and the INR paid for the foreign bill", async () => {
    const res = await exportOf(acc, "supplier-payments-register");
    expect(res.status).toBe(200);
    expect(parseCsv(res.text)[0]).toEqual([
      ...FINANCE_EXPORT_COLUMNS["supplier-payments-register"],
    ]);
    expect(dataRows(res.text)).toEqual([
      [
        "PAYMENT",
        "2026-06-10",
        "Fin Palm supplier",
        "INR-JUN-1",
        "BANK_TRANSFER",
        "UTR-S1",
        "INR",
        "1000.00",
        "20.00",
        "",
      ],
      [
        "PAYMENT",
        "2026-06-13",
        "Fin Palm supplier",
        "THB-JUN-1",
        "BANK_TRANSFER",
        "UTR-T1",
        "THB",
        "200.00",
        "0.00",
        "5400.00",
      ],
      [
        "PAYMENT",
        "2026-06-14",
        "Fin Palm supplier",
        "INR-JUN-1",
        "BANK_TRANSFER",
        "UTR-S2",
        "INR",
        "100.00",
        "0.00",
        "",
      ],
      [
        "REVERSAL",
        "2026-06-17",
        "Fin Palm supplier",
        "INR-JUN-1",
        "BANK_TRANSFER",
        "UTR-S2",
        "INR",
        "-100.00",
        "0.00",
        "",
      ],
      [
        "PAYMENT",
        "2026-06-30",
        "Fin Palm supplier",
        "BT-JUN-1",
        "BANK_TRANSFER",
        "UTR-BT",
        "INR",
        "10.00",
        "0.00",
        "",
      ],
    ]);
  });

  it("export own sees the payments of its own bills only (none of the month)", async () => {
    expect(dataRows((await exportOf(ownAcc, "supplier-payments-register")).text)).toEqual([]);
  });

  it("is refused without the supplier payments key (403 naming it), with the customer key only", async () => {
    const res = await exportOf(onlyCust, "supplier-payments-register");
    expect(res.status).toBe(403);
    expect(res.body.requiredPermission).toBe(SUPPLIER_KEY);
  });

  it("excludes another organisation's payment and the days either side of the range", async () => {
    const text = (await exportOf(acc, "supplier-payments-register")).text;
    expect(text).not.toContain("ORG-B-UTR");
    expect(text).not.toContain("UTR-BEF");
    expect(text).not.toContain("UTR-BA");
  });
});

describe("sensitive key and finance.export matrix (AC-22)", () => {
  const cases: [FinanceRegister, string][] = [
    ["sales-register", SALES_KEY],
    ["receipts-register", SALES_KEY],
    ["purchase-register", SUPPLIER_KEY],
    ["supplier-payments-register", SUPPLIER_KEY],
  ];

  for (const [register, key] of cases) {
    it(`${register}: 403 naming finance.export without it, even with the register's key`, async () => {
      const res = await exportOf(noExport, register);
      expect(res.status).toBe(403);
      expect(res.body.requiredPermission).toBe("finance.export");
      expect(String(res.headers["content-type"] ?? "")).not.toMatch(/text\/csv/);
    });

    it(`${register}: 403 naming ${key} with finance.export and without the key`, async () => {
      const res = await exportOf(noSens, register);
      expect(res.status).toBe(403);
      expect(res.body.requiredPermission).toBe(key);
      expect(String(res.headers["content-type"] ?? "")).not.toMatch(/text\/csv/);
    });
  }

  it("every register is refused for a caller without finance.export on any key (the matrix holds)", async () => {
    for (const register of FINANCE_REGISTERS) {
      expect((await exportOf(noExport, register)).status, register).toBe(403);
    }
  });
});

describe("audit", () => {
  it("writes one FINANCE_EXPORTED row per export with the register, the range and the count, never row data", async () => {
    const before = (await exportAudits()).length;
    const res = await exportOf(acc, "sales-register");
    const rowCount = dataRows(res.text).length;
    const rows = await exportAudits();
    expect(rows.length).toBe(before + 1);
    const latest = rows[rows.length - 1];
    expect(latest?.entityType).toBe("Organization");
    const accUser = await ctx.prisma.user.findFirstOrThrow({
      where: { email: "fin5-acc@ghar.test" },
      select: { id: true },
    });
    expect(latest?.actorUserId).toBe(accUser.id);
    expect(latest?.after).toEqual({ register: "sales-register", from: FROM, to: TO, rowCount });
    const serialised = JSON.stringify(latest);
    expect(serialised).not.toContain(inv.inv1?.number as string);
    expect(serialised).not.toContain("Fin5");
  });

  it("a refused export (403, 400) writes no audit row", async () => {
    const before = (await exportAudits()).length;
    await exportOf(noExport, "purchase-register");
    await exportOf(acc, "purchase-register", "?from=2026-06-30&to=2026-06-01");
    expect((await exportAudits()).length).toBe(before);
  });
});

describe("export size limit", () => {
  it("answers 422 export_too_large above EXPORT_MAX_ROWS and writes nothing; a narrower range is served", async () => {
    // The purchase register: 10 001 bills dated 1 January 2031 (a month of its own, outside the other tests).
    await rawQuery(
      `INSERT INTO "SupplierBill" ("id", "organizationId", "supplierId", "billNo", "billNoNormalised", "billDate",
         "currency", "amountMinor", "gstMinor", "itcEligible", "createdById", "ownerDepartmentId", "createdAt")
       SELECT gen_random_uuid(), $1::uuid, $2::uuid, 'BULK-' || i, 'bulk-' || i, '2031-01-01', 'INR', 1000, 0,
         false, $3::uuid, NULL, now()
       FROM generate_series(1, 10001) AS i`,
      [ctx.orgA, hotelSupplierId, ownAccId],
    );
    const before = (await exportAudits()).length;
    const big = await exportOf(acc, "purchase-register", "?from=2031-01-01&to=2031-01-31");
    expect(big.status).toBe(422);
    expect(big.body.fieldErrors?.[0]).toMatchObject({ code: "export_too_large" });
    expect(big.body.status).toBe(422);
    expect((await exportAudits()).length).toBe(before);

    const narrow = await exportOf(acc, "purchase-register", "?from=2031-01-02&to=2031-01-31");
    expect(narrow.status).toBe(200);
    expect(dataRows(narrow.text)).toEqual([]);
  }, 120_000);
});
