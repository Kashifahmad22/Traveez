/**
 * FIN-007-BE TCS on overseas-package receipts (D-096) on PostgreSQL through the real API (database f7_be).
 * Covers the worked examples T5 (two receipts on one package, summary, status) and T6 (receipt date picks the rule:
 * 31 Mar vs 1 Apr, RULE_NOT_CONFIGURED, PENDING then confirm, half-away rounding), a domestic booking with no TCS,
 * reversal and refund effects, the database freeze of the TCS columns, the preview equal to what recording stores,
 * access (sensitive key, finance.create, record scope, identical 404s), the receipt PDF lines and the TCS register.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FINANCE_EXPORT_COLUMNS } from "@ghar/contracts";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATES } from "../../src/db/seed-data";
import { formatPaise } from "../../src/quotations/quotation-pdf-format";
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

const REASON = "FIN-007 test reason";
const TARGET_30L = "30000000"; // ₹3,00,000
const EXP = `${API}/finance/exports`;
const TCS_RULE = "TCS_OVERSEAS_PKG";
const TEST_RULE = "TEST_TCS_PRE_APR26";

let ctx: Crm3Context;
let f: Fixture;
/** Accounts (the default template): finance all, sensitive.customer_payments. */
let acc: Browser;
/** Accounts without sensitive.customer_payments. */
let noSens: Browser;
/** Finance rights at scope own only: the bookings are the sales executive's, so every booking is out of scope. */
let finOwn: Browser;
/** The Sales Executive template: no finance key. */
let salesExec: Browser;

type Booking = { bookingId: string; customerId: string; number: string };
const bk = {} as Record<"t5" | "t6" | "dom", Booking>;

/** Binary or text download with the browser's cookies. */
async function download(b: Browser, url: string): Promise<{ status: number; buffer: Buffer }> {
  const cookie = [...b.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  const res = await request(ctx.app.getHttpServer())
    .get(url)
    .set("Cookie", cookie)
    .buffer(true)
    .parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on("data", (c: Buffer) => chunks.push(c));
      r.on("end", () => cb(null, Buffer.concat(chunks)));
    });
  return { status: res.status, buffer: res.body as Buffer };
}

/** Text of a PDF through poppler's pdftotext (whitespace collapsed). */
function pdfText(bytes: Buffer): string {
  const dir = mkdtempSync(join(tmpdir(), "fin7-pdf-"));
  const file = join(dir, "receipt.pdf");
  try {
    writeFileSync(file, bytes);
    return execFileSync("pdftotext", [file, "-"], { encoding: "utf8" }).replace(/\s+/g, " ");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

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

const template = (name: string) => {
  const t = DEFAULT_TEMPLATES.find((x) => x.name === name);
  if (!t) throw new Error(`no default template ${name}`);
  return t;
};

const received = (
  bookingId: string,
  amount: bigint | string | number,
  paidOn: string,
  b: Browser = acc,
) =>
  call(b, "post", `${B}/${bookingId}/payments`, {
    idempotencyKey: randomUUID(),
    amountPaise: String(amount),
    method: "BANK_TRANSFER",
    status: "RECEIVED",
    paidOn,
  });

const pending = (bookingId: string, amount: bigint | string | number, paidOn: string) =>
  call(acc, "post", `${B}/${bookingId}/payments`, {
    idempotencyKey: randomUUID(),
    amountPaise: String(amount),
    method: "CHEQUE",
    status: "PENDING",
    paidOn,
    reference: "CHQ-0777",
  });

const confirm = (paymentId: string, receivedOn: string) =>
  call(acc, "post", `${API}/payments/${paymentId}/confirm`, { receivedOn });

const refund = (paymentId: string, amount: string) =>
  call(acc, "post", `${API}/payments/${paymentId}/refunds`, {
    kind: "REFUND",
    idempotencyKey: randomUUID(),
    amountPaise: amount,
    method: "UPI",
    returnedOn: kolkataDate(0),
    reason: REASON,
  });

const reverse = (paymentId: string) =>
  call(acc, "post", `${API}/payments/${paymentId}/refunds`, {
    kind: "REVERSAL",
    idempotencyKey: randomUUID(),
    reason: REASON,
  });

const listOf = (bookingId: string, b: Browser = acc) =>
  call(b, "get", `${B}/${bookingId}/payments`);

const previewOf = (bookingId: string, amount: string, receivedOn: string, b: Browser = acc) =>
  call(
    b,
    "get",
    `${B}/${bookingId}/payments/tcs-preview?amountPaise=${amount}&receivedOn=${receivedOn}`,
  );

const registerOf = (from: string, to: string, b: Browser = acc) =>
  download(b, `${EXP}/tcs-register?from=${from}&to=${to}`).then((r) => ({
    status: r.status,
    text: r.buffer.toString("utf8"),
  }));

/** The register's data rows (BOM and header removed), as CSV lines. */
const rowsOf = (text: string): string[] =>
  text
    .replace(/^\uFEFF/, "")
    .split("\r\n")
    .filter((l) => l !== "")
    .slice(1);

const HEADER = FINANCE_EXPORT_COLUMNS["tcs-register"].join(",");

/** The rule effective only up to 31 Mar 2026 (5%), inserted for the T6 receipt-date test. */
async function insertPreAprilRule(): Promise<void> {
  const user = await ctx.prisma.user.findFirstOrThrow({ where: { organizationId: ctx.orgA } });
  await ctx.prisma.taxRule.create({
    data: {
      organizationId: ctx.orgA,
      code: TEST_RULE,
      name: "Test TCS before 1 Apr 2026 (5%)",
      taxType: "TCS",
      side: "CUSTOMER",
      supplyModels: [],
      categories: [],
      rateBps: 500,
      itcPolicy: "NONE",
      valuationMethod: "FULL_VALUE",
      conditions: { appliesTo: "OVERSEAS_TOUR_PACKAGE" },
      effectiveFrom: new Date("2025-04-01T00:00:00.000Z"),
      effectiveTo: new Date("2026-03-31T00:00:00.000Z"),
      status: "PENDING_CA",
      createdById: user.id,
    },
  });
}

beforeAll(async () => {
  ctx = await setupCrm3({ SALES: salesGrants, APPROVER: approverGrants });
  const costs = await person("fin7-costs@ghar.test", "SALES", costGrants, [...COST_KEYS]);
  const accounts = template("Accounts");
  acc = await person("fin7-accounts@ghar.test", "ACCOUNTS", accounts.grants, accounts.sensitive);
  noSens = await person(
    "fin7-nosens@ghar.test",
    "ACCOUNTS",
    [...accounts.grants, g("enquiries", "view", "all")],
    [],
  );
  finOwn = await person(
    "fin7-own@ghar.test",
    "ACCOUNTS",
    [
      g("bookings", "view", "all"),
      g("finance", "view", "own"),
      g("finance", "create", "own"),
      g("finance", "export", "own"),
    ],
    ["sensitive.customer_payments"],
  );
  salesExec = await person("fin7-sales@ghar.test", "SALES", template("Sales Executive").grants, []);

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
  f = {
    ctx,
    sales: who(ctx, "SALES"),
    costs,
    approver: who(ctx, "APPROVER"),
    hotelId,
    vehicleId,
  };
  const overseas = { isOverseasPackage: true, targetGrandTotalPaise: TARGET_30L };
  bk.t5 = await freshBooking(f, "fin7 t5", undefined, overseas);
  bk.t6 = await freshBooking(f, "fin7 t6", undefined, overseas);
  bk.dom = await freshBooking(f, "fin7 domestic");
}, 300_000);

afterAll(async () => {
  await ctx?.close();
});

// ---------------------------------------------------------------------------------------------------------
describe("T5: two receipts on a ₹3,00,000 overseas package", () => {
  it("the booking total is ₹3,00,000 (the target price is met exactly)", async () => {
    const s = (await listOf(bk.t5.bookingId)).body.summary;
    expect(s.totalPaise).toBe(TARGET_30L);
  });

  it("₹90,000 received → TCS ₹1,800 at 2% (rule PENDING_CA, so an estimate)", async () => {
    const r = await received(bk.t5.bookingId, 9_000_000, kolkataDate(0));
    expect(r.status).toBe(201);
    expect(r.body.tcs).toEqual({
      status: "COLLECTED",
      ruleCode: TCS_RULE,
      rateBps: 200,
      basePaise: "9000000",
      tcsPaise: "180000",
      estimate: true,
    });
  });

  it("₹2,10,000 more → TCS ₹4,200; summary collected ₹6,000, outstanding 0, PAID", async () => {
    const r = await received(bk.t5.bookingId, 21_000_000, kolkataDate(0));
    expect(r.status).toBe(201);
    expect(r.body.tcs.tcsPaise).toBe("420000");
    const s = (await listOf(bk.t5.bookingId)).body.summary;
    expect(s.tcs).toEqual({ collectedPaise: "600000", receiptsWithoutRule: 0, estimate: true });
    expect(s.netReceivedPaise).toBe(TARGET_30L);
    expect(s.outstandingPaise).toBe("0");
    expect(s.status).toBe("PAID");
  });

  it("the audit row of the receipt names the rule code, never the amounts", async () => {
    const row = await ctx.prisma.auditLog.findFirst({
      where: { organizationId: ctx.orgA, action: "PAYMENT_RECORDED" },
      orderBy: [{ at: "desc" }, { id: "desc" }],
    });
    expect(row?.after).toMatchObject({ tcsStatus: "COLLECTED", tcsRuleCode: TCS_RULE });
    expect(JSON.stringify(row?.after)).not.toMatch(/180000|9000000/);
  });
});

describe("T6: the receipt date picks the rule", () => {
  let pre31Receipt = "";
  let rulePayment = "";
  let aprPayment = "";
  let pendingPayment = "";

  it("31 Mar 2026 with only the seeded rule (from 1 Apr 2026) → RULE_NOT_CONFIGURED, receipt recorded", async () => {
    const r = await received(bk.t6.bookingId, 1_000_000, "2026-03-31");
    expect(r.status).toBe(201);
    expect(r.body.tcs).toEqual({ status: "RULE_NOT_CONFIGURED", basePaise: "1000000" });
    expect(r.body.status).toBe("RECEIVED");
    pre31Receipt = r.body.id as string;
    const s = (await listOf(bk.t6.bookingId)).body.summary;
    expect(s.tcs).toEqual({ collectedPaise: "0", receiptsWithoutRule: 1, estimate: false });
    expect(s.netReceivedPaise).toBe("1000000");
  });

  it("the preview says the same for 31 Mar and the receipt is never recomputed later", async () => {
    const p = await previewOf(bk.t6.bookingId, "1000000", "2026-03-31");
    expect(p.status).toBe(200);
    expect(p.body).toEqual({
      applicable: true,
      tcs: { status: "RULE_NOT_CONFIGURED", basePaise: "1000000" },
    });
    const list = await listOf(bk.t6.bookingId);
    expect(list.body.payments.find((x: { id: string }) => x.id === pre31Receipt).tcs).toEqual({
      status: "RULE_NOT_CONFIGURED",
      basePaise: "1000000",
    });
  });

  it("a rule effective to 31 Mar 2026 at 5% is picked for 31 Mar, and 1 Apr picks the seeded 2%", async () => {
    await insertPreAprilRule();
    const mar = await received(bk.t6.bookingId, 2_000_000, "2026-03-31");
    expect(mar.status).toBe(201);
    expect(mar.body.tcs).toEqual({
      status: "COLLECTED",
      ruleCode: TEST_RULE,
      rateBps: 500,
      basePaise: "2000000",
      tcsPaise: "100000",
      estimate: true,
    });
    rulePayment = mar.body.id as string;
    const apr = await received(bk.t6.bookingId, 2_000_000, "2026-04-01");
    expect(apr.status).toBe(201);
    expect(apr.body.tcs).toMatchObject({ ruleCode: TCS_RULE, rateBps: 200, tcsPaise: "40000" });
    aprPayment = apr.body.id as string;
  });

  it("the preview on 1 Apr equals the TCS that recording stored", async () => {
    const p = await previewOf(bk.t6.bookingId, "2000000", "2026-04-01");
    expect(p.body).toEqual({
      applicable: true,
      tcs: (await listOf(bk.t6.bookingId)).body.payments.find(
        (x: { id: string }) => x.id === aprPayment,
      ).tcs,
    });
  });

  it("rounding: ₹10,000.25 at 2% is ₹200.01 (half away from zero, 20000.5 paise → 20001)", async () => {
    const r = await received(bk.t6.bookingId, 1_000_025, kolkataDate(0));
    expect(r.status).toBe(201);
    expect(r.body.tcs).toMatchObject({ basePaise: "1000025", tcsPaise: "20001" });
  });

  it("PENDING carries no TCS; confirming it on a later date uses the confirm date's rule", async () => {
    const p = await pending(bk.t6.bookingId, 500_000, "2026-03-31");
    expect(p.status).toBe(201);
    expect(p.body.tcs).toBeNull();
    pendingPayment = p.body.id as string;
    const c = await confirm(pendingPayment, kolkataDate(0));
    expect(c.status).toBe(200);
    expect(c.body.tcs).toEqual({
      status: "COLLECTED",
      ruleCode: TCS_RULE,
      rateBps: 200,
      basePaise: "500000",
      tcsPaise: "10000",
      estimate: true,
    });
  });

  it("a reversal drops the receipt's TCS from collected; a refund leaves it unchanged", async () => {
    const before = (await listOf(bk.t6.bookingId)).body.summary.tcs.collectedPaise as string;
    const rev = await reverse(rulePayment);
    expect(rev.status).toBe(201);
    const afterRev = (await listOf(bk.t6.bookingId)).body.summary;
    expect(BigInt(afterRev.tcs.collectedPaise)).toBe(BigInt(before) - 100_000n);
    // Received 1,000,000 + 2,000,000 + 2,000,000 + 1,000,025 + 500,000, less the reversed 2,000,000.
    expect(afterRev.netReceivedPaise).toBe("4500025");
    const beforeRefund = afterRev.tcs.collectedPaise;
    const r = await refund(aprPayment, "500000");
    expect(r.status).toBe(201);
    const afterRefund = (await listOf(bk.t6.bookingId)).body.summary;
    expect(afterRefund.tcs.collectedPaise).toBe(beforeRefund);
    expect(afterRefund.tcs.receiptsWithoutRule).toBe(1);
  });

  it("the stored TCS columns cannot be changed (database trigger)", async () => {
    await expect(
      ctx.prisma.customerPayment.update({ where: { id: aprPayment }, data: { tcsPaise: 1n } }),
    ).rejects.toThrow(/frozen once set/);
    await expect(
      ctx.prisma.customerPayment.update({
        where: { id: pendingPayment },
        data: { tcsRuleCode: "X" },
      }),
    ).rejects.toThrow(/frozen once set|changes only from PENDING/);
  });

  it("the receipt PDF of a TCS receipt shows the package amount, the TCS line and the provisional notice", async () => {
    const res = await download(acc, `${API}/payments/${rulePayment}/receipt`);
    expect(res.status).toBe(200);
    const text = pdfText(res.buffer);
    expect(text).toContain("Package amount");
    expect(text).toContain(`TCS collected (5.00%)`);
    expect(text).toContain(`Total received`);
    expect(text).toContain(formatPaise("2100000"));
    expect(text).toContain("TCS rate provisional, pending CA confirmation.");
    expect(text).toContain("not a tax invoice");
  });

  it("the receipt PDF of a receipt without a rule says the rule is not configured for the date", async () => {
    const res = await download(acc, `${API}/payments/${pre31Receipt}/receipt`);
    expect(res.status).toBe(200);
    expect(pdfText(res.buffer)).toContain("TCS: rule not configured for this date");
  });

  it("the TCS register: exact header and rows for 31 Mar to 1 Apr", async () => {
    const reg = await registerOf("2026-03-31", "2026-04-01");
    expect(reg.status).toBe(200);
    expect(reg.text.replace(/^\uFEFF/, "").split("\r\n")[0]).toBe(HEADER);
    const cust = (await ctx.prisma.customer.findUniqueOrThrow({ where: { id: bk.t6.customerId } }))
      .displayName;
    const rows = rowsOf(reg.text);
    const pre = (await listOf(bk.t6.bookingId)).body.payments;
    const receiptOf = (id: string) => pre.find((x: { id: string }) => x.id === id).receiptNumber;
    expect(rows).toEqual(
      [
        [
          "TCS_RULE_MISSING",
          receiptOf(pre31Receipt),
          "2026-03-31",
          bk.t6.number,
          cust,
          "10000.00",
          "",
          "",
          "",
          "",
        ],
        [
          "TCS",
          receiptOf(rulePayment),
          "2026-03-31",
          bk.t6.number,
          cust,
          "20000.00",
          "5.00",
          "1000.00",
          TEST_RULE,
          "true",
        ],
        [
          "TCS",
          receiptOf(aprPayment),
          "2026-04-01",
          bk.t6.number,
          cust,
          "20000.00",
          "2.00",
          "400.00",
          TCS_RULE,
          "true",
        ],
      ].map((r) => r.join(",")),
    );
  });
});

describe("summary.tcs with no payments yet", () => {
  it("a TCS booking with zero payments has summary.tcs = {0, 0, false}; a domestic one has null", async () => {
    const overseas = await freshBooking(f, "fin7 empty overseas", undefined, {
      isOverseasPackage: true,
      targetGrandTotalPaise: TARGET_30L,
    });
    const empty = await listOf(overseas.bookingId);
    expect(empty.status).toBe(200);
    expect(empty.body.payments).toEqual([]);
    expect(empty.body.summary.tcs).toEqual({
      collectedPaise: "0",
      receiptsWithoutRule: 0,
      estimate: false,
    });
    const domestic = await freshBooking(f, "fin7 empty domestic");
    const plain = await listOf(domestic.bookingId);
    expect(plain.body.summary.tcs).toBeNull();
  });
});

describe("a domestic booking carries no TCS", () => {
  it("tcs is null on every payment view and in the summary", async () => {
    const r = await received(bk.dom.bookingId, 100_000, kolkataDate(0));
    expect(r.status).toBe(201);
    expect(r.body.tcs).toBeNull();
    const list = await listOf(bk.dom.bookingId);
    expect(list.body.summary.tcs).toBeNull();
    expect(list.body.payments.every((x: { tcs: unknown }) => x.tcs === null)).toBe(true);
    const p = await previewOf(bk.dom.bookingId, "100000", kolkataDate(0));
    expect(p.body).toEqual({ applicable: false, tcs: null });
  });

  it("its receipt PDF has no TCS line", async () => {
    const list = await listOf(bk.dom.bookingId);
    const id = list.body.payments[0].id as string;
    const res = await download(acc, `${API}/payments/${id}/receipt`);
    const text = pdfText(res.buffer);
    expect(text).toContain("Amount received");
    expect(text).not.toContain("TCS");
  });
});

describe("access", () => {
  it("the preview needs finance.create and sensitive.customer_payments", async () => {
    expect((await previewOf(bk.t5.bookingId, "100", kolkataDate(0), noSens)).status).toBe(403);
    expect((await previewOf(bk.t5.bookingId, "100", kolkataDate(0), salesExec)).status).toBe(403);
  });

  it("the preview of a booking out of scope is 404, the same as a missing booking", async () => {
    const outside = await previewOf(bk.t5.bookingId, "100", kolkataDate(0), finOwn);
    const missing = await previewOf(
      "00000000-0000-7000-8000-000000000000",
      "100",
      kolkataDate(0),
      acc,
    );
    expect(outside.status).toBe(404);
    expect(missing.status).toBe(404);
    // Same problem body; only the per-request correlation id differs.
    expect({ ...outside.body, correlationId: null }).toEqual({
      ...missing.body,
      correlationId: null,
    });
  });

  it("the preview validates its query (a zero amount is 400)", async () => {
    const res = await previewOf(bk.t5.bookingId, "0", kolkataDate(0));
    expect(res.status).toBe(400);
  });

  it("the TCS register needs finance.export and sensitive.customer_payments", async () => {
    expect((await registerOf(kolkataDate(0), kolkataDate(0), noSens)).status).toBe(403);
    expect((await registerOf(kolkataDate(0), kolkataDate(0), salesExec)).status).toBe(403);
  });

  it("the TCS register rows are bounded by the caller's finance scope", async () => {
    const reg = await registerOf(kolkataDate(0), kolkataDate(0), finOwn);
    expect(reg.status).toBe(200);
    expect(rowsOf(reg.text)).toEqual([]);
  });
});

describe("the TCS register for today", () => {
  it("lists the TCS receipts of today and the reversal as a negative row", async () => {
    const today = kolkataDate(0);
    const reg = await registerOf(today, today);
    expect(reg.status).toBe(200);
    const cust5 = (await ctx.prisma.customer.findUniqueOrThrow({ where: { id: bk.t5.customerId } }))
      .displayName;
    const cust6 = (await ctx.prisma.customer.findUniqueOrThrow({ where: { id: bk.t6.customerId } }))
      .displayName;
    const t5 = (await listOf(bk.t5.bookingId)).body.payments as { receiptNumber: string }[];
    const t6 = (await listOf(bk.t6.bookingId)).body.payments as { receiptNumber: string }[];
    // t6 is oldest first: [31 Mar receipt, 31 Mar 5% receipt, 1 Apr receipt, rounding receipt, confirmed pending].
    const expected = [
      [
        "TCS",
        t5[0]?.receiptNumber,
        today,
        bk.t5.number,
        cust5,
        "90000.00",
        "2.00",
        "1800.00",
        TCS_RULE,
        "true",
      ],
      [
        "TCS",
        t5[1]?.receiptNumber,
        today,
        bk.t5.number,
        cust5,
        "210000.00",
        "2.00",
        "4200.00",
        TCS_RULE,
        "true",
      ],
      [
        "TCS",
        t6[3]?.receiptNumber,
        today,
        bk.t6.number,
        cust6,
        "10000.25",
        "2.00",
        "200.01",
        TCS_RULE,
        "true",
      ],
      [
        "TCS",
        t6[4]?.receiptNumber,
        today,
        bk.t6.number,
        cust6,
        "5000.00",
        "2.00",
        "100.00",
        TCS_RULE,
        "true",
      ],
      [
        "REVERSAL",
        t6[1]?.receiptNumber,
        today,
        bk.t6.number,
        cust6,
        "-20000.00",
        "5.00",
        "-1000.00",
        TEST_RULE,
        "true",
      ],
    ].map((r) => r.join(","));
    expect([...rowsOf(reg.text)].sort()).toEqual([...expected].sort());
  });

  it("the export is audited FINANCE_EXPORTED with the register and the count", async () => {
    const audits = await ctx.prisma.auditLog.findMany({
      where: { organizationId: ctx.orgA, action: "FINANCE_EXPORTED" },
    });
    expect(
      audits.some((a) => (a.after as { register?: string })?.register === "tcs-register"),
    ).toBe(true);
  });
});

describe("the frozen TCS and the preview do not depend on the booking's other figures", () => {
  it("the register header is the contract's columns", () => {
    expect(HEADER).toBe(
      "recordType,receiptNumber,date,booking,customer,base,ratePercent,tcs,ruleCode,estimate",
    );
  });
});
