/**
 * FIN-001-BE customer payments ledger (D-079) on PostgreSQL through the real API (database ghar_fin1_be).
 * Covers: advance, instalments, exact and partial payment, overpayment (pending counts), PENDING and FAILED
 * rules, receipts (gapless numbers, frozen snapshot, real PDF), refunds and reversals, idempotent replays,
 * concurrent submits and returns, cancelled bookings, database immutability (triggers and CHECKs), access
 * (sensitive key, record scope, organisation, default templates), the leak guard and the audit rows.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { paymentLeakKeys } from "@ghar/contracts";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATES } from "../../src/db/seed-data";
import { createEmployee, login } from "./support/fixtures";
import { API, call, setupCrm3, who, type Crm3Context, g } from "./support/crm4";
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

const REASON = "FIN-001 test reason";
const NO_BOOKING = "00000000-0000-7000-8000-000000000000";

let ctx: Crm3Context;
let f: Fixture;
/** Accounts (the default Accounts template): finance all, sensitive.customer_payments. */
let acc: Browser;
let accEmp = "";
/** finance.view at scope all, no create or approve. */
let finView: Browser;
/** Finance rights at scope own only (the bookings are the sales executive's). */
let finOwn: Browser;
/** The Accounts template without sensitive.customer_payments. */
let noSens: Browser;
/** A finance user of organisation B. */
let orgBFin: Browser;
let salesExec: Browser;
let ops: Browser;
let hotelMgr: Browser;
let transport: Browser;

type Booking = { bookingId: string; customerId: string; enquiryId: string; number: string };
const bk: Record<string, Booking> = {};
const bkOf = (key: string): Booking => {
  const b = bk[key];
  if (!b) throw new Error(`booking ${key} not set up`);
  return b;
};

const sumOf = async (b: Browser, bookingId: string) =>
  (await call(b, "get", `${B}/${bookingId}/payments`)).body.summary as Record<string, string>;
const totalOf = async (bookingId: string): Promise<bigint> => {
  const t = (await sumOf(acc, bookingId)).totalPaise;
  if (t === undefined) throw new Error("summary has no totalPaise");
  return BigInt(t);
};
const ruleOf = (res: { body: Record<string, unknown> }) =>
  (res.body.fieldErrors as { code: string }[] | undefined)?.[0]?.code;

/** A RECEIVED payment of `amount` paise, today, bank transfer. */
const received = (
  b: Browser,
  bookingId: string,
  amount: bigint | string | number,
  extra: Record<string, unknown> = {},
) =>
  call(b, "post", `${B}/${bookingId}/payments`, {
    idempotencyKey: randomUUID(),
    amountPaise: String(amount),
    method: "BANK_TRANSFER",
    status: "RECEIVED",
    paidOn: kolkataDate(0),
    ...extra,
  });

const pending = (
  b: Browser,
  bookingId: string,
  amount: bigint | string | number,
  extra: Record<string, unknown> = {},
) =>
  call(b, "post", `${B}/${bookingId}/payments`, {
    idempotencyKey: randomUUID(),
    amountPaise: String(amount),
    method: "CHEQUE",
    status: "PENDING",
    paidOn: kolkataDate(0),
    reference: "CHQ-0042",
    ...extra,
  });

const refund = (
  b: Browser,
  paymentId: string,
  amount: bigint | string | number,
  extra: Record<string, unknown> = {},
) =>
  call(b, "post", `${API}/payments/${paymentId}/refunds`, {
    kind: "REFUND",
    idempotencyKey: randomUUID(),
    amountPaise: String(amount),
    method: "UPI",
    returnedOn: kolkataDate(0),
    reason: REASON,
    ...extra,
  });

const reverse = (b: Browser, paymentId: string, extra: Record<string, unknown> = {}) =>
  call(b, "post", `${API}/payments/${paymentId}/refunds`, {
    kind: "REVERSAL",
    idempotencyKey: randomUUID(),
    reason: REASON,
    ...extra,
  });

const confirm = (b: Browser, paymentId: string, receivedOn = kolkataDate(0)) =>
  call(b, "post", `${API}/payments/${paymentId}/confirm`, { receivedOn });

const failPayment = (b: Browser, paymentId: string, reason = "Cheque bounced at the bank") =>
  call(b, "post", `${API}/payments/${paymentId}/fail`, { reason });

const listOf = (b: Browser, bookingId: string) => call(b, "get", `${B}/${bookingId}/payments`);

/** Binary download with the browser's cookies (the JSON helper cannot read PDFs). */
async function download(b: Browser, url: string) {
  const cookie = [...b.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  return request(ctx.app.getHttpServer())
    .get(url)
    .set("Cookie", cookie)
    .buffer(true)
    .parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
}

/** Text of a PDF through poppler's pdftotext. A missing tool fails the test with a clear message. */
function pdfText(bytes: Buffer): string {
  const dir = mkdtempSync(join(tmpdir(), "fin1-pdf-"));
  const file = join(dir, "receipt.pdf");
  try {
    writeFileSync(file, bytes);
    return execFileSync("pdftotext", [file, "-"], { encoding: "utf8" }).replace(/\s+/g, " ");
  } catch (e) {
    throw new Error(`pdftotext (poppler-utils) must be installed: ${(e as Error).message}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Creates an employee of organisation A with the grants, logs in and returns the browser and employee id. */
async function person(
  email: string,
  departmentCode: string,
  grants: ReturnType<typeof g>[],
  sensitive: (typeof COST_KEYS)[number][] | string[] = [],
): Promise<{ browser: Browser; employeeId: string }> {
  const e = await createEmployee(ctx.prisma, ctx.orgA, {
    email,
    name: email.split("@")[0] ?? email,
    departmentCode,
    grants,
    sensitive: sensitive as never,
  });
  return { browser: await login(ctx.app, email), employeeId: e.employeeId };
}

const template = (name: string) => {
  const t = DEFAULT_TEMPLATES.find((x) => x.name === name);
  if (!t) throw new Error(`no default template ${name}`);
  return t;
};

const PAYMENT_ROUTES_FOR = (id: string, bookingId: string) => [
  { label: "GET /bookings/:id/payments", run: (b: Browser) => listOf(b, bookingId) },
  {
    label: "POST /bookings/:id/payments",
    run: (b: Browser) => received(b, bookingId, 1),
  },
  { label: "POST /payments/:id/confirm", run: (b: Browser) => confirm(b, id) },
  { label: "POST /payments/:id/fail", run: (b: Browser) => failPayment(b, id) },
  { label: "POST /payments/:id/refunds", run: (b: Browser) => refund(b, id, 1) },
  {
    label: "GET /payments/:id/receipt",
    run: (b: Browser) => download(b, `${API}/payments/${id}/receipt`),
  },
];

beforeAll(async () => {
  ctx = await setupCrm3({
    SALES: salesGrants,
    APPROVER: approverGrants,
  });
  const costs = await person("fin1-costs@ghar.test", "SALES", costGrants, [...COST_KEYS]);
  const accounts = template("Accounts");
  const acct = await person(
    "fin1-accounts@ghar.test",
    "ACCOUNTS",
    accounts.grants,
    accounts.sensitive,
  );
  acc = acct.browser;
  accEmp = acct.employeeId;
  finView = (
    await person(
      "fin1-view@ghar.test",
      "ACCOUNTS",
      [g("bookings", "view", "all"), g("finance", "view", "all"), g("customers", "view", "all")],
      ["sensitive.customer_payments"],
    )
  ).browser;
  finOwn = (
    await person(
      "fin1-own@ghar.test",
      "ACCOUNTS",
      [
        g("bookings", "view", "all"),
        g("finance", "view", "own"),
        g("finance", "create", "own"),
        g("finance", "approve", "own"),
      ],
      ["sensitive.customer_payments"],
    )
  ).browser;
  // Accounts without the sensitive key: it still reads the booking (enquiry visibility granted here).
  noSens = (
    await person(
      "fin1-nosens@ghar.test",
      "ACCOUNTS",
      [...accounts.grants, g("enquiries", "view", "all")],
      [],
    )
  ).browser;
  salesExec = (
    await person("fin1-sales-exec@ghar.test", "SALES", template("Sales Executive").grants, [])
  ).browser;
  ops = (
    await person(
      "fin1-ops@ghar.test",
      "OPS",
      template("Operations").grants,
      template("Operations").sensitive,
    )
  ).browser;
  hotelMgr = (
    await person(
      "fin1-hotel@ghar.test",
      "HOTELS",
      template("Hotel Manager").grants,
      template("Hotel Manager").sensitive,
    )
  ).browser;
  transport = (
    await person("fin1-transport@ghar.test", "TRANSPORT", template("Transport Manager").grants, [])
  ).browser;

  // Organisation B: a finance user with every finance key and the sensitive key (foreign-id checks).
  await createEmployee(ctx.prisma, ctx.orgB, {
    email: "fin1-orgb@ghar-b.test",
    name: "Org B finance",
    departmentCode: "ACCOUNTS",
    grants: [
      g("bookings", "view", "all"),
      g("finance", "view", "all"),
      g("finance", "create", "all"),
      g("finance", "approve", "all"),
    ],
    sensitive: ["sensitive.customer_payments"] as never,
  });
  orgBFin = await login(ctx.app, "fin1-orgb@ghar-b.test");

  // Pricing needs a default GST registration of the organisation (as in the BOOK-001 spec).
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
    costs: costs.browser,
    approver: who(ctx, "APPROVER"),
    hotelId,
    vehicleId,
  };
  for (const key of [
    "main",
    "full",
    "part",
    "rev",
    "revAfter",
    "refPend",
    "fail",
    "idem",
    "conc",
    "cancel",
    "receipt",
  ]) {
    bk[key] = await freshBooking(f, key);
  }
}, 300_000);

afterAll(async () => {
  await ctx?.close();
});

// ---------------------------------------------------------------------------------------------------------
describe("recording: advance, instalments, pending, limits", () => {
  let total = 0n;
  let a = 0n;
  let pendingId = "";
  let remainderId = "";

  beforeAll(async () => {
    total = await totalOf(bkOf("main").bookingId);
    a = total / 5n;
  });

  it("an advance is a RECEIVED payment: 201, a receipt number, PARTIALLY_PAID, outstanding reduced", async () => {
    const res = await received(acc, bkOf("main").bookingId, a, {
      method: "UPI",
      reference: "UPI-9001",
    });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("RECEIVED");
    expect(res.body.receiptNumber).toMatch(/^R-\d{4}-\d{4,}$/);
    expect(res.body.amountPaise).toBe(a.toString());
    expect(res.body.refundablePaise).toBe(a.toString());
    expect(res.body.bookingId).toBe(bkOf("main").bookingId);
    expect(res.body.customerId).toBe(bkOf("main").customerId);
    expect(res.body.receivedOn).toBe(kolkataDate(0));
    const s = await sumOf(acc, bkOf("main").bookingId);
    expect(s.receivedPaise).toBe(a.toString());
    expect(s.netReceivedPaise).toBe(a.toString());
    expect(s.outstandingPaise).toBe((total - a).toString());
    expect(s.status).toBe("PARTIALLY_PAID");
  });

  it("instalments add up and the status stays PARTIALLY_PAID", async () => {
    expect((await received(acc, bkOf("main").bookingId, a)).status).toBe(201);
    const s = await sumOf(acc, bkOf("main").bookingId);
    expect(s.receivedPaise).toBe((a * 2n).toString());
    expect(s.status).toBe("PARTIALLY_PAID");
  });

  it("a PENDING payment is shown but never collected and gets no receipt number", async () => {
    const p = pending(acc, bkOf("main").bookingId, a);
    const res = await p;
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("PENDING");
    expect(res.body.receiptNumber).toBeNull();
    expect(res.body.receivedOn).toBeNull();
    expect(res.body.refundablePaise).toBe("0");
    pendingId = res.body.id as string;
    const s = await sumOf(acc, bkOf("main").bookingId);
    expect(s.pendingPaise).toBe(a.toString());
    expect(s.receivedPaise).toBe((a * 2n).toString());
    expect(s.netReceivedPaise).toBe((a * 2n).toString());
    expect(s.outstandingPaise).toBe((total - a * 2n).toString());
  });

  it("a payment above the outstanding balance is refused, pending counted: 422 exceeds_outstanding", async () => {
    const over = total - a * 3n + 1n;
    const res = await received(acc, bkOf("main").bookingId, over);
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe("exceeds_outstanding");
    const pendingRes = await pending(acc, bkOf("main").bookingId, over);
    expect(pendingRes.status).toBe(422);
    expect(ruleOf(pendingRes)).toBe("exceeds_outstanding");
  });

  it("the exact remainder is accepted; confirming the pending payment makes the booking PAID", async () => {
    const remainder = total - a * 3n;
    const res = await received(acc, bkOf("main").bookingId, remainder);
    expect(res.status).toBe(201);
    remainderId = res.body.id as string;
    let s = await sumOf(acc, bkOf("main").bookingId);
    expect(s.status).toBe("PARTIALLY_PAID");
    expect(s.outstandingPaise).toBe(a.toString());

    const c = await confirm(acc, pendingId);
    expect(c.status).toBe(200);
    expect(c.body.status).toBe("RECEIVED");
    expect(c.body.receiptNumber).toMatch(/^R-\d{4}-\d{4,}$/);
    expect(c.body.receivedOn).toBe(kolkataDate(0));
    s = await sumOf(acc, bkOf("main").bookingId);
    expect(s.receivedPaise).toBe(total.toString());
    expect(s.pendingPaise).toBe("0");
    expect(s.outstandingPaise).toBe("0");
    expect(s.status).toBe("PAID");
    expect(remainderId).not.toBe("");
  });

  it("nothing more can be recorded on a fully paid booking (422 exceeds_outstanding)", async () => {
    const res = await received(acc, bkOf("main").bookingId, 1);
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe("exceeds_outstanding");
  });

  it("the ledger lists payments oldest first with server-computed rights", async () => {
    const res = await listOf(acc, bkOf("main").bookingId);
    expect(res.status).toBe(200);
    expect(res.body.bookingNumber).toBe(bkOf("main").number);
    expect(res.body.canRecord).toBe(true);
    expect(res.body.canReturn).toBe(true);
    const times = (res.body.payments as { recordedAt: string; id: string }[]).map(
      (p) => `${p.recordedAt}|${p.id}`,
    );
    expect(times).toEqual([...times].sort());
    expect(res.body.payments).toHaveLength(4);
  });

  it("validation: a zero amount, an unknown method and a future payment date are 400 or 422", async () => {
    expect((await received(acc, bkOf("main").bookingId, "0")).status).toBe(400);
    expect(
      (
        await call(acc, "post", `${B}/${bkOf("main").bookingId}/payments`, {
          idempotencyKey: randomUUID(),
          amountPaise: "1",
          method: "BITCOIN",
          status: "RECEIVED",
          paidOn: kolkataDate(0),
        })
      ).status,
    ).toBe(400);
    const future = await received(acc, bkOf("main").bookingId, 1, { paidOn: kolkataDate(1) });
    expect(future.status).toBe(422);
    expect(ruleOf(future)).toBe("date_in_future");
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("failed and pending payments", () => {
  let total = 0n;
  let pendingId = "";

  beforeAll(async () => {
    total = await totalOf(bkOf("fail").bookingId);
    const res = await pending(acc, bkOf("fail").bookingId, total / 4n);
    expect(res.status).toBe(201);
    pendingId = res.body.id as string;
  });

  it("failing a pending payment: FAILED with a reason, no receipt, not counted", async () => {
    const res = await failPayment(acc, pendingId);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("FAILED");
    expect(res.body.receiptNumber).toBeNull();
    expect(res.body.failureReason).toBe("Cheque bounced at the bank");
    expect(res.body.failedBy).not.toBeNull();
    const s = await sumOf(acc, bkOf("fail").bookingId);
    expect(s.pendingPaise).toBe("0");
    expect(s.receivedPaise).toBe("0");
    expect(s.outstandingPaise).toBe(total.toString());
  });

  it("a fail reason is required (400); a confirm date in the future is 422", async () => {
    const p2 = await pending(acc, bkOf("fail").bookingId, 1);
    expect(p2.status).toBe(201);
    expect((await call(acc, "post", `${API}/payments/${p2.body.id}/fail`, {})).status).toBe(400);
    const future = await confirm(acc, p2.body.id as string, kolkataDate(1));
    expect(future.status).toBe(422);
    expect(ruleOf(future)).toBe("date_in_future");
    expect((await failPayment(acc, p2.body.id as string, "Wrong entry")).status).toBe(200);
  });

  it("a failed payment no longer counts: the full amount can be recorded", async () => {
    const res = await received(acc, bkOf("fail").bookingId, total);
    expect(res.status).toBe(201);
    const s = await sumOf(acc, bkOf("fail").bookingId);
    expect(s.status).toBe("PAID");
  });

  it("a failed or received payment cannot be failed or confirmed again: 422 payment_not_pending", async () => {
    expect(ruleOf(await failPayment(acc, pendingId))).toBe("payment_not_pending");
    expect((await failPayment(acc, pendingId)).status).toBe(422);
    expect((await confirm(acc, pendingId)).status).toBe(422);
    const recordedId = (await listOf(acc, bkOf("fail").bookingId)).body.payments.find(
      (p: { status: string }) => p.status === "RECEIVED",
    ).id as string;
    const c = await confirm(acc, recordedId);
    expect(c.status).toBe(422);
    expect(ruleOf(c)).toBe("payment_not_pending");
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("refunds and reversals", () => {
  it("a full refund takes the booking to REFUNDED; a second refund of the same payment is refused", async () => {
    const total = await totalOf(bkOf("full").bookingId);
    const x = await received(acc, bkOf("full").bookingId, total);
    expect(x.status).toBe(201);
    const r = await refund(acc, x.body.id as string, total);
    expect(r.status).toBe(201);
    expect(r.body.refundablePaise).toBe("0");
    expect(r.body.returns).toHaveLength(1);
    expect(r.body.returns[0].kind).toBe("REFUND");
    expect(r.body.returns[0].method).toBe("UPI");
    const s = await sumOf(acc, bkOf("full").bookingId);
    expect(s.refundedPaise).toBe(total.toString());
    expect(s.netReceivedPaise).toBe("0");
    expect(s.outstandingPaise).toBe(total.toString());
    expect(s.status).toBe("REFUNDED");
    const again = await refund(acc, x.body.id as string, 1);
    expect(again.status).toBe(422);
    expect(ruleOf(again)).toBe("exceeds_refundable");
  });

  it("a partial refund reduces the refundable remainder and the balance is recalculated", async () => {
    const total = await totalOf(bkOf("part").bookingId);
    const half = total / 2n;
    const quarter = total / 4n;
    const x = await received(acc, bkOf("part").bookingId, half);
    const id = x.body.id as string;
    const over = await refund(acc, id, half + 1n);
    expect(over.status).toBe(422);
    expect(ruleOf(over)).toBe("exceeds_refundable");
    const future = await refund(acc, id, 1, { returnedOn: kolkataDate(1) });
    expect(future.status).toBe(422);
    expect(ruleOf(future)).toBe("date_in_future");
    const r = await refund(acc, id, quarter);
    expect(r.status).toBe(201);
    expect(r.body.refundablePaise).toBe((half - quarter).toString());
    const s = await sumOf(acc, bkOf("part").bookingId);
    expect(s.netReceivedPaise).toBe((half - quarter).toString());
    expect(s.outstandingPaise).toBe((total - (half - quarter)).toString());
    expect(s.status).toBe("PARTIALLY_PAID");
    // the remainder can still be refunded, once
    expect((await refund(acc, id, half - quarter)).status).toBe(201);
    expect((await refund(acc, id, 1)).status).toBe(422);
  });

  it("a reversal needs a reason (400); it reverses the whole payment; a second reversal is refused", async () => {
    const total = await totalOf(bkOf("rev").bookingId);
    const amount = total / 3n;
    const x = await received(acc, bkOf("rev").bookingId, amount);
    const id = x.body.id as string;
    const noReason = await call(acc, "post", `${API}/payments/${id}/refunds`, {
      kind: "REVERSAL",
      idempotencyKey: randomUUID(),
    });
    expect(noReason.status).toBe(400);
    const shortReason = await reverse(acc, id, { reason: "no" });
    expect(shortReason.status).toBe(400);

    const r = await reverse(acc, id);
    expect(r.status).toBe(201);
    expect(r.body.returns[0].kind).toBe("REVERSAL");
    expect(r.body.returns[0].amountPaise).toBe(amount.toString());
    expect(r.body.returns[0].method).toBeNull();
    expect(r.body.returns[0].returnedOn).toBeNull();
    expect(r.body.refundablePaise).toBe("0");
    const s = await sumOf(acc, bkOf("rev").bookingId);
    expect(s.reversedPaise).toBe(amount.toString());
    expect(s.netReceivedPaise).toBe("0");
    expect(s.refundedPaise).toBe("0");
    expect(s.status).toBe("UNPAID");

    const second = await reverse(acc, id);
    expect(second.status).toBe(422);
    expect(ruleOf(second)).toBe("reversal_after_refund");
    const afterReversal = await refund(acc, id, 1);
    expect(afterReversal.status).toBe(422);
    expect(ruleOf(afterReversal)).toBe("exceeds_refundable");
  });

  it("a reversal after a refund is refused: 422 reversal_after_refund", async () => {
    const total = await totalOf(bkOf("revAfter").bookingId);
    const x = await received(acc, bkOf("revAfter").bookingId, total / 2n);
    const id = x.body.id as string;
    expect((await refund(acc, id, total / 10n)).status).toBe(201);
    const res = await reverse(acc, id);
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe("reversal_after_refund");
  });

  it("a refund of a PENDING payment is refused: 422 payment_not_received", async () => {
    const total = await totalOf(bkOf("refPend").bookingId);
    const tenth = total / 10n;
    const x = await received(acc, bkOf("refPend").bookingId, total - tenth);
    expect(x.status).toBe(201);
    const p = await pending(acc, bkOf("refPend").bookingId, tenth);
    expect(p.status).toBe(201);
    const res = await refund(acc, p.body.id as string, 1);
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe("payment_not_received");
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("idempotent submits", () => {
  it("the same key and body replay the stored payment: 200, same id, one row", async () => {
    const booking = bkOf("idem").bookingId;
    const total = await totalOf(booking);
    const key = randomUUID();
    const body = {
      idempotencyKey: key,
      amountPaise: String(total / 4n),
      method: "CASH",
      status: "RECEIVED",
      paidOn: kolkataDate(0),
    };
    const first = await call(acc, "post", `${B}/${booking}/payments`, body);
    expect(first.status).toBe(201);
    const replay = await call(acc, "post", `${B}/${booking}/payments`, body);
    expect(replay.status).toBe(200);
    expect(replay.body.id).toBe(first.body.id);
    expect(replay.body.receiptNumber).toBe(first.body.receiptNumber);
    const rows = await ctx.prisma.customerPayment.count({ where: { idempotencyKey: key } });
    expect(rows).toBe(1);
  });

  it("the same key with another body is refused: 422 idempotency_key_reused", async () => {
    const booking = bkOf("idem").bookingId;
    const key = (await listOf(acc, booking)).body.payments[0].id as string;
    const row = await ctx.prisma.customerPayment.findUniqueOrThrow({ where: { id: key } });
    const res = await call(acc, "post", `${B}/${booking}/payments`, {
      idempotencyKey: row.idempotencyKey,
      amountPaise: "1",
      method: "CASH",
      status: "RECEIVED",
      paidOn: kolkataDate(0),
    });
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe("idempotency_key_reused");
  });

  it("a refund replays with the same key and body (200) and is refused with another body (422)", async () => {
    const booking = bkOf("idem").bookingId;
    const x = await received(acc, booking, 10000);
    const id = x.body.id as string;
    const key = randomUUID();
    const body = {
      kind: "REFUND",
      idempotencyKey: key,
      amountPaise: "4000",
      method: "UPI",
      returnedOn: kolkataDate(0),
      reason: REASON,
    };
    const first = await call(acc, "post", `${API}/payments/${id}/refunds`, body);
    expect(first.status).toBe(201);
    const replay = await call(acc, "post", `${API}/payments/${id}/refunds`, body);
    expect(replay.status).toBe(200);
    expect(replay.body.id).toBe(id);
    expect(replay.body.returns).toHaveLength(1);
    expect(await ctx.prisma.customerPaymentReturn.count({ where: { idempotencyKey: key } })).toBe(
      1,
    );
    const other = await call(acc, "post", `${API}/payments/${id}/refunds`, {
      ...body,
      amountPaise: "4001",
    });
    expect(other.status).toBe(422);
    expect(ruleOf(other)).toBe("idempotency_key_reused");
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("concurrency: the limits hold under simultaneous requests", () => {
  it("five simultaneous payments that together exceed the total: exactly two succeed", async () => {
    const booking = bkOf("conc").bookingId;
    const total = await totalOf(booking);
    const amount = total / 3n + 1n;
    const results = await Promise.all(
      Array.from({ length: 5 }, () => received(acc, booking, amount)),
    );
    const ok = results.filter((r) => r.status === 201);
    const refused = results.filter((r) => r.status === 422);
    expect(ok).toHaveLength(2);
    expect(refused).toHaveLength(3);
    for (const r of refused) expect(ruleOf(r)).toBe("exceeds_outstanding");
    const sum = await ctx.prisma.customerPayment.aggregate({
      where: { bookingId: booking, status: "RECEIVED" },
      _sum: { amountPaise: true },
    });
    expect(sum._sum.amountPaise).toBe(amount * 2n);
    expect((sum._sum.amountPaise ?? 0n) <= total).toBe(true);
  });

  it("five simultaneous refunds over the refundable amount: exactly two succeed, never over", async () => {
    const booking = bkOf("conc").bookingId;
    const id = (
      await ctx.prisma.customerPayment.findFirstOrThrow({
        where: { bookingId: booking, status: "RECEIVED" },
        orderBy: { recordedAt: "asc" },
        select: { id: true, amountPaise: true },
      })
    ).id;
    const original = (
      await ctx.prisma.customerPayment.findUniqueOrThrow({
        where: { id },
        select: { amountPaise: true },
      })
    ).amountPaise;
    const amount = original / 3n + 1n;
    const results = await Promise.all(Array.from({ length: 5 }, () => refund(acc, id, amount)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    const refused = results.filter((r) => r.status === 422);
    expect(refused).toHaveLength(3);
    for (const r of refused) expect(ruleOf(r)).toBe("exceeds_refundable");
    const returned = await ctx.prisma.customerPaymentReturn.aggregate({
      where: { paymentId: id },
      _sum: { amountPaise: true },
    });
    expect(returned._sum.amountPaise).toBe(amount * 2n);
    expect((returned._sum.amountPaise ?? 0n) <= original).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("cancelled bookings", () => {
  let x1 = "";
  let p1 = "";
  let total = 0n;

  beforeAll(async () => {
    const booking = bkOf("cancel").bookingId;
    total = await totalOf(booking);
    const r1 = await received(acc, booking, total / 4n);
    expect(r1.status).toBe(201);
    x1 = r1.body.id as string;
    const pr = await pending(acc, booking, total / 4n);
    expect(pr.status).toBe(201);
    p1 = pr.body.id as string;
    const cancel = await call(ctx.owner, "post", `${B}/${booking}/status`, {
      expectedVersion: 1,
      to: "CANCELLED",
      reason: "Customer cancelled the trip",
    });
    expect(cancel.status).toBe(200);
  });

  it("no new payment on a cancelled booking: 422 booking_cancelled; the balance is zero", async () => {
    const res = await received(acc, bkOf("cancel").bookingId, 1);
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe("booking_cancelled");
    const s = await sumOf(acc, bkOf("cancel").bookingId);
    expect(s.outstandingPaise).toBe("0");
    expect(s.totalPaise).toBe(total.toString());
    expect(s.pendingPaise).toBe((total / 4n).toString());
  });

  it("refunds and confirmations stay allowed on a cancelled booking", async () => {
    expect((await refund(acc, x1, total / 100n)).status).toBe(201);
    const c = await confirm(acc, p1);
    expect(c.status).toBe(200);
    expect(c.body.receiptNumber).toMatch(/^R-\d{4}-\d{4,}$/);
    const list = await listOf(acc, bkOf("cancel").bookingId);
    expect(list.body.bookingStatus).toBe("CANCELLED");
    expect(list.body.summary.outstandingPaise).toBe("0");
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("receipts", () => {
  let receiptId = "";
  let receiptNo = "";
  let pendingId = "";

  beforeAll(async () => {
    const booking = bkOf("receipt").bookingId;
    const total = await totalOf(booking);
    const r = await received(acc, booking, total / 2n, { method: "CARD", reference: "POS-REF-77" });
    expect(r.status).toBe(201);
    receiptId = r.body.id as string;
    receiptNo = r.body.receiptNumber as string;
    pendingId = (await pending(acc, booking, 1)).body.id as string;
  });

  it("a RECEIVED payment's receipt is an A4 PDF attachment, not cached, with the receipt number in its name", async () => {
    const res = await download(acc, `${API}/payments/${receiptId}/receipt`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("application/pdf");
    expect(res.headers["content-disposition"]).toBe(
      `attachment; filename="receipt-${receiptNo}.pdf"`,
    );
    expect(res.headers["cache-control"]).toBe("no-store");
    expect((res.body as Buffer).subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });

  it("the receipt text carries the number, the title and 'not a tax invoice', and no GSTIN", async () => {
    const res = await download(acc, `${API}/payments/${receiptId}/receipt`);
    const text = pdfText(res.body as Buffer);
    expect(text).toContain(receiptNo);
    expect(text).toContain("Payment receipt");
    expect(text).toContain("This is a payment receipt, not a tax invoice.");
    expect(text).not.toMatch(/GSTIN/i);
  });

  it("a PENDING payment has no receipt: 422 payment_not_received", async () => {
    const res = await download(acc, `${API}/payments/${pendingId}/receipt`);
    expect(res.status).toBe(422);
  });

  it("the receipt is rendered from the frozen snapshot: renaming the customer and the organisation changes nothing", async () => {
    const before = await ctx.prisma.customerPayment.findUniqueOrThrow({
      where: { id: receiptId },
      select: { receiptSnapshot: true },
    });
    const booking = await ctx.prisma.booking.findUniqueOrThrow({
      where: { id: bkOf("receipt").bookingId },
      select: { customerId: true },
    });
    await ctx.prisma.customer.update({
      where: { id: booking.customerId },
      data: { displayName: "Renamed After Receipt" },
    });
    await ctx.prisma.organization.update({
      where: { id: ctx.orgA },
      data: { tradeName: "Renamed Trade After Receipt" },
    });
    const after = await ctx.prisma.customerPayment.findUniqueOrThrow({
      where: { id: receiptId },
      select: { receiptSnapshot: true },
    });
    expect(after.receiptSnapshot).toEqual(before.receiptSnapshot);
    const text = pdfText(
      (await download(acc, `${API}/payments/${receiptId}/receipt`)).body as Buffer,
    );
    expect(text).not.toContain("Renamed After Receipt");
    expect(text).not.toContain("Renamed Trade After Receipt");
    expect(text).toContain(receiptNo);
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("database guards (triggers and checks)", () => {
  let recvId = "";
  let pendId = "";
  let retId = "";

  beforeAll(async () => {
    const booking = bkOf("receipt").bookingId;
    recvId = (await listOf(acc, booking)).body.payments.find(
      (p: { status: string }) => p.status === "RECEIVED",
    ).id as string;
    pendId = (await listOf(acc, booking)).body.payments.find(
      (p: { status: string }) => p.status === "PENDING",
    ).id as string;
    const rr = await refund(acc, recvId, 100);
    expect(rr.status).toBe(201);
    retId = rr.body.returns[0].id as string;
  });

  const refused = async (sql: string) => {
    await expect(ctx.prisma.$executeRawUnsafe(sql)).rejects.toThrow();
  };

  it("a RECEIVED payment cannot change amount, status or receipt, and cannot be deleted", async () => {
    await refused(`UPDATE "CustomerPayment" SET "amountPaise" = 1 WHERE "id" = '${recvId}'`);
    await refused(`UPDATE "CustomerPayment" SET "status" = 'FAILED' WHERE "id" = '${recvId}'`);
    await refused(
      `UPDATE "CustomerPayment" SET "receiptNumber" = 'R-2026-9999' WHERE "id" = '${recvId}'`,
    );
    await refused(`DELETE FROM "CustomerPayment" WHERE "id" = '${recvId}'`);
  });

  it("a PENDING payment cannot change its amount, and its status can only move to RECEIVED or FAILED with its receipt columns", async () => {
    await refused(`UPDATE "CustomerPayment" SET "amountPaise" = 2 WHERE "id" = '${pendId}'`);
    await refused(`UPDATE "CustomerPayment" SET "status" = 'RECEIVED' WHERE "id" = '${pendId}'`);
    await refused(`UPDATE "CustomerPayment" SET "status" = 'FAILED' WHERE "id" = '${pendId}'`);
  });

  it("the payment ledger cannot be truncated", async () => {
    await refused(`TRUNCATE "CustomerPayment"`);
    await refused(`TRUNCATE "CustomerPaymentReturn"`);
  });

  it("a return cannot be updated, deleted or truncated", async () => {
    await refused(`UPDATE "CustomerPaymentReturn" SET "amountPaise" = 1 WHERE "id" = '${retId}'`);
    await refused(
      `UPDATE "CustomerPaymentReturn" SET "reason" = 'changed later' WHERE "id" = '${retId}'`,
    );
    await refused(`DELETE FROM "CustomerPaymentReturn" WHERE "id" = '${retId}'`);
  });

  it("a return above what is left of the payment is refused by the database", async () => {
    const row = await ctx.prisma.customerPayment.findUniqueOrThrow({
      where: { id: recvId },
      select: { amountPaise: true, bookingId: true, organizationId: true },
    });
    await expect(
      ctx.prisma.customerPaymentReturn.create({
        data: {
          organizationId: row.organizationId,
          paymentId: recvId,
          bookingId: row.bookingId,
          idempotencyKey: randomUUID(),
          kind: "REFUND",
          amountPaise: row.amountPaise,
          method: "CASH",
          returnedOn: new Date(`${kolkataDate(0)}T00:00:00.000Z`),
          reason: "Too much",
          recordedById: accEmp,
        },
      }),
    ).rejects.toThrow();
  });

  it("a payment cannot point at another customer than its booking's, and a PENDING payment cannot claim a receipt", async () => {
    const other = await ctx.prisma.customer.findFirstOrThrow({
      where: {
        organizationId: ctx.orgA,
        id: {
          not: (
            await ctx.prisma.booking.findUniqueOrThrow({
              where: { id: bkOf("receipt").bookingId },
              select: { customerId: true },
            })
          ).customerId,
        },
      },
      select: { id: true },
    });
    const row = await ctx.prisma.customerPayment.findUniqueOrThrow({
      where: { id: recvId },
      select: { bookingId: true, organizationId: true },
    });
    await expect(
      ctx.prisma.customerPayment.create({
        data: {
          organizationId: row.organizationId,
          bookingId: row.bookingId,
          customerId: other.id,
          idempotencyKey: randomUUID(),
          status: "PENDING",
          amountPaise: 1n,
          method: "CASH",
          paidOn: new Date(`${kolkataDate(0)}T00:00:00.000Z`),
          recordedById: accEmp,
        },
      }),
    ).rejects.toThrow();
    await refused(`UPDATE "CustomerPayment" SET "status" = 'RECEIVED' WHERE "id" = '${pendId}'`);
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("access: sensitive key, record scope, organisation, templates", () => {
  const first = () => bkOf("main").bookingId;
  let mainPaymentId = "";
  let mainPendingId = "";

  beforeAll(async () => {
    const list = (await listOf(acc, first())).body.payments as { id: string; status: string }[];
    mainPaymentId = list.find((p) => p.status === "RECEIVED")?.id ?? "";
    // The recording block confirmed the only pending payment, so this is normally empty.
    mainPendingId = list.find((p) => p.status === "PENDING")?.id ?? "";
  });

  it("without sensitive.customer_payments every payment route is 403 (the key is checked first)", async () => {
    for (const r of PAYMENT_ROUTES_FOR(mainPaymentId, first())) {
      const res = await r.run(noSens);
      expect(res.status, r.label).toBe(403);
    }
    expect((await noSens.get(`${B}/${first()}`)).status).toBe(200);
  });

  it("the booking view of such a user has no payment key at all", async () => {
    const res = await noSens.get(`${B}/${first()}`);
    expect(paymentLeakKeys(res.body)).toEqual([]);
    // AC-15 (D-095): the status alone is shown, without the sensitive key.
    const view = (await listOf(acc, first())).body.summary as { status: string };
    expect(res.body.paymentStatus).toEqual({ status: view.status, overdue: expect.any(Boolean) });
  });

  it("read-only finance sees the ledger with canRecord and canReturn false; cannot record or refund (403)", async () => {
    const list = await listOf(finView, first());
    expect(list.status).toBe(200);
    expect(list.body.canRecord).toBe(false);
    expect(list.body.canReturn).toBe(false);
    expect((await received(finView, first(), 1)).status).toBe(403);
    expect((await refund(finView, mainPaymentId, 1)).status).toBe(403);
    expect((await confirm(finView, mainPendingId || mainPaymentId)).status).toBe(403);
    expect((await download(finView, `${API}/payments/${mainPaymentId}/receipt`)).status).toBe(200);
  });

  it("finance rights at scope own: a booking of another employee is 404 on every route", async () => {
    expect((await listOf(finOwn, first())).status).toBe(404);
    expect((await received(finOwn, first(), 1)).status).toBe(404);
    expect((await refund(finOwn, mainPaymentId, 1)).status).toBe(404);
    expect((await confirm(finOwn, mainPaymentId)).status).toBe(404);
    expect((await download(finOwn, `${API}/payments/${mainPaymentId}/receipt`)).status).toBe(404);
  });

  it("another organisation and a missing id are indistinguishable 404s on every payment route", async () => {
    for (const r of PAYMENT_ROUTES_FOR(mainPaymentId, first())) {
      const foreign = await r.run(orgBFin);
      expect(foreign.status, `${r.label} foreign`).toBe(404);
    }
    const missing = await Promise.all([
      listOf(acc, NO_BOOKING),
      received(acc, NO_BOOKING, 1),
      confirm(acc, NO_BOOKING),
      failPayment(acc, NO_BOOKING),
      refund(acc, NO_BOOKING, 1),
      download(acc, `${API}/payments/${NO_BOOKING}/receipt`),
    ]);
    for (const m of missing) expect(m.status).toBe(404);
    const foreignList = await listOf(orgBFin, first());
    expect(JSON.stringify(foreignList.body)).not.toContain(mainPaymentId);
  });

  it("the default Sales Executive, Operations, Hotel and Transport templates are refused (403) on every payment route", async () => {
    for (const who of [salesExec, ops, hotelMgr, transport]) {
      for (const r of PAYMENT_ROUTES_FOR(mainPaymentId, first())) {
        const res = await r.run(who);
        expect(res.status, r.label).toBe(403);
      }
    }
  });

  it("the Accounts template reads the booking, the list and every payment route", async () => {
    expect((await acc.get(`${B}/${first()}`)).status).toBe(200);
    const list = await acc.get(B);
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).toContain(first());
    expect((await listOf(acc, first())).status).toBe(200);
    expect((await download(acc, `${API}/payments/${mainPaymentId}/receipt`)).status).toBe(200);
  });

  it("the booking list and detail of sales, operations and hotel users carry no payment key", async () => {
    for (const who of [salesExec, ops, hotelMgr, transport, f.sales]) {
      const list = await who.get(B);
      expect(paymentLeakKeys(list.body), "list").toEqual([]);
      const detail = await who.get(`${B}/${first()}`);
      if (detail.status === 200) {
        expect(paymentLeakKeys(detail.body), "detail").toEqual([]);
      }
    }
    const customer = await f.sales.get(`${API}/customers/${bkOf("main").customerId}`);
    expect(customer.status).toBe(200);
    expect(paymentLeakKeys(customer.body)).toEqual([]);
  });

  it("payments and returns are linked to the right booking and customer", async () => {
    const payment = await ctx.prisma.customerPayment.findFirstOrThrow({
      where: { id: mainPaymentId },
      select: { bookingId: true, customerId: true, organizationId: true, returns: true },
    });
    expect(payment.bookingId).toBe(first());
    expect(payment.customerId).toBe(bkOf("main").customerId);
    expect(payment.organizationId).toBe(ctx.orgA);
    const returns = await ctx.prisma.customerPaymentReturn.findMany({
      where: { bookingId: bkOf("receipt").bookingId },
    });
    expect(returns.length).toBeGreaterThan(0);
    for (const r of returns) expect(r.organizationId).toBe(ctx.orgA);
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("audit and numbering", () => {
  it("every payment mutation wrote its audit row: ids and codes only, no amounts", async () => {
    const rows = await ctx.prisma.auditLog.findMany({
      where: {
        organizationId: ctx.orgA,
        action: {
          in: [
            "PAYMENT_RECORDED",
            "PAYMENT_CONFIRMED",
            "PAYMENT_FAILED",
            "PAYMENT_REFUNDED",
            "PAYMENT_REVERSED",
          ],
        },
      },
    });
    const actions = new Set(rows.map((r) => r.action));
    for (const a of [
      "PAYMENT_RECORDED",
      "PAYMENT_CONFIRMED",
      "PAYMENT_FAILED",
      "PAYMENT_REFUNDED",
      "PAYMENT_REVERSED",
    ])
      expect(actions.has(a), a).toBe(true);
    for (const r of rows) {
      expect(r.entityType).toBe("CustomerPayment");
      expect(r.entityId).toBeTruthy();
      const after = (r.after ?? {}) as Record<string, unknown>;
      expect(
        Object.keys(after).some((k) => /amount|paise|reason|note|reference/i.test(k)),
        r.action,
      ).toBe(false);
    }
  });

  it("receipt numbers are gapless per organisation and the sequence matches the counter", async () => {
    const withReceipt = await ctx.prisma.customerPayment.findMany({
      where: { organizationId: ctx.orgA, receiptNumber: { not: null } },
      select: { receiptNumber: true },
    });
    const seqs = withReceipt
      .map((r) => Number((r.receiptNumber ?? "").split("-")[2]))
      .sort((x, y) => x - y);
    expect(seqs.length).toBeGreaterThan(5);
    expect(seqs).toEqual(seqs.map((_, i) => i + 1));
    const org = await ctx.prisma.organization.findUniqueOrThrow({
      where: { id: ctx.orgA },
      select: { lastReceiptSeq: true },
    });
    expect(org.lastReceiptSeq).toBe(seqs.length);
  });

  it("a failed or pending payment never took a receipt number", async () => {
    const none = await ctx.prisma.customerPayment.findMany({
      where: { organizationId: ctx.orgA, status: { in: ["PENDING", "FAILED"] } },
      select: { receiptNumber: true },
    });
    expect(none.length).toBeGreaterThan(0);
    for (const n of none) expect(n.receiptNumber).toBeNull();
  });
});
