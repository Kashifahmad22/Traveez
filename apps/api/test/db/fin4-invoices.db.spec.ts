/**
 * FIN-004-BE draft invoices and credit notes (D-092) on PostgreSQL through the real API (database f4_be).
 * Covers: the GST registration address (append-only, latest wins), issue (draft series, financial-year boundary,
 * the copied quotation pricing, every 422 code, idempotent replay and conflict, concurrent issue), credit notes
 * (FULL and PARTIAL, the split over the lines by allocateAcross, exact sums, the balance, concurrent notes, date
 * rules, FY series), immutability and the database guards, the PDFs (draft title and watermark), the sensitive key
 * (403 first), the booking finance scope (identical 404) and the audit rows.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Prisma } from "../../src/generated/prisma/client";
import { allocateAcross } from "@ghar/money";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decodeStoredEngine } from "../../src/quotations/quotation-pricing";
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

const REASON = "FIN-004 test reason";
const INV = `${API}/invoices`;
const REG = `${API}/gst-registrations`;
const GSTIN = "07ABCDE1234F1Z5";
const OTHER_GSTIN = "07ZZZZZ9999Z9Z9";
const ADDRESS = {
  line1: "12 MG Road",
  line2: "Near the station",
  city: "Panaji",
  pincode: "403001",
};
const NO_ID = "00000000-0000-7000-8000-000000000000";

let ctx: Crm3Context;
let f: Fixture;
/** Finance view, create and approve at scope all, with the sensitive key. */
let acc: Browser;
/** Finance rights at scope own (the bookings are the sales executive's), with the sensitive key. */
let finOwn: Browser;
/** Finance at scope all, without the sensitive key. */
let noSens: Browser;
/** A finance user of organisation B (foreign-id checks). */
let orgBFin: Browser;
let regId = "";
let regTwoId = "";

type Booking = { bookingId: string; customerId: string; number: string };
const bk: Record<string, Booking> = {};
const bkOf = (key: string): Booking => {
  const b = bk[key];
  if (!b) throw new Error(`booking ${key} not set up`);
  return b;
};
/** Invoice ids and numbers recorded by the tests, in the order they are issued. */
const inv: Record<string, { id: string; number: string; total: bigint }> = {};

const ruleOf = (res: { body: Record<string, unknown> }) =>
  (res.body.fieldErrors as { code: string }[] | undefined)?.[0]?.code;

const issue = (b: Browser, bookingId: string, extra: Record<string, unknown> = {}) =>
  call(b, "post", `${B}/${bookingId}/invoices`, { idempotencyKey: randomUUID(), ...extra });

const credit = (b: Browser, invoiceId: string, extra: Record<string, unknown> = {}) =>
  call(b, "post", `${INV}/${invoiceId}/credit-notes`, {
    idempotencyKey: randomUUID(),
    kind: "PARTIAL",
    amountPaise: "1000",
    reason: REASON,
    ...extra,
  });

const fullCredit = (b: Browser, invoiceId: string, extra: Record<string, unknown> = {}) =>
  call(b, "post", `${INV}/${invoiceId}/credit-notes`, {
    idempotencyKey: randomUUID(),
    kind: "FULL",
    reason: REASON,
    ...extra,
  });

const getInvoice = (b: Browser, id: string) => call(b, "get", `${INV}/${id}`);

/**
 * Test-only: changes a GST registration row past its immutability trigger (the replica role, one transaction).
 * Production code never does this; the registration rules are otherwise unreachable without a second organisation.
 */
async function tamperRegistration(id: string, set: string): Promise<void> {
  await ctx.prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);
    await tx.$executeRawUnsafe(`UPDATE "GstRegistration" SET ${set} WHERE "id" = '${id}'`);
  });
}

/** Confirms a booking (the owner holds every key). */
async function confirm(bookingId: string): Promise<void> {
  const r = await call(ctx.owner, "post", `${B}/${bookingId}/status`, {
    expectedVersion: 1,
    to: "CONFIRMED",
  });
  if (r.status !== 200) throw new Error(`confirm failed ${r.status} ${JSON.stringify(r.body)}`);
}

async function start(bookingId: string): Promise<void> {
  const r = await call(ctx.owner, "post", `${B}/${bookingId}/status`, {
    expectedVersion: 2,
    to: "IN_PROGRESS",
  });
  if (r.status !== 200) throw new Error(`start failed ${r.status} ${JSON.stringify(r.body)}`);
}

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

/**
 * Pages of a PDF as text (poppler's pdftotext -raw: a rotated watermark comes out as words on separate lines, so
 * whitespace is collapsed; form feeds separate the pages).
 */
function pdfPages(bytes: Buffer): string[] {
  const dir = mkdtempSync(join(tmpdir(), "fin4-pdf-"));
  const file = join(dir, "doc.pdf");
  try {
    writeFileSync(file, bytes);
    const text = execFileSync("pdftotext", ["-raw", file, "-"], { encoding: "utf8" });
    const pages = text.split("\f").map((p) => p.replace(/\s+/g, " ").trim());
    if (pages.length > 0 && pages[pages.length - 1] === "") pages.pop();
    return pages;
  } catch (e) {
    throw new Error(`pdftotext (poppler-utils) must be installed: ${(e as Error).message}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const WATERMARK = "DRAFT – NOT A TAX INVOICE";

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

beforeAll(async () => {
  ctx = await setupCrm3({
    SALES: salesGrants,
    APPROVER: approverGrants,
  });
  const costs = await person("fin4-costs@ghar.test", "SALES", costGrants, [...COST_KEYS]);
  acc = await person(
    "fin4-accounts@ghar.test",
    "ACCOUNTS",
    [
      g("bookings", "view", "all"),
      g("finance", "view", "all"),
      g("finance", "create", "all"),
      g("finance", "approve", "all"),
      g("customers", "view", "all"),
    ],
    ["sensitive.customer_payments"],
  );
  finOwn = await person(
    "fin4-own@ghar.test",
    "ACCOUNTS",
    [
      g("bookings", "view", "all"),
      g("finance", "view", "own"),
      g("finance", "create", "own"),
      g("finance", "approve", "own"),
    ],
    ["sensitive.customer_payments"],
  );
  noSens = await person(
    "fin4-nosens@ghar.test",
    "ACCOUNTS",
    [
      g("bookings", "view", "all"),
      g("finance", "view", "all"),
      g("finance", "create", "all"),
      g("finance", "approve", "all"),
    ],
    [],
  );

  await createEmployee(ctx.prisma, ctx.orgB, {
    email: "fin4-orgb@ghar-b.test",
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
  orgBFin = await login(ctx.app, "fin4-orgb@ghar-b.test");

  // Pricing needs a default GST registration of the organisation (in force from before the test invoice dates).
  const reg = await ctx.owner.post(REG, {
    gstin: GSTIN,
    stateCode: "07",
    registrationType: "REGULAR",
    effectiveFrom: "2025-04-01",
    isDefault: true,
    reason: REASON,
  });
  if (reg.status !== 201) throw new Error(`gst failed ${reg.status} ${JSON.stringify(reg.body)}`);
  regId = reg.body.id as string;

  const hotelId = await hotelRecord(ctx);
  const vehicleId = await vehicleRecord(ctx);
  f = {
    ctx,
    sales: who(ctx, "SALES"),
    costs: costs,
    approver: who(ctx, "APPROVER"),
    hotelId,
    vehicleId,
  };
  for (const key of [
    "main",
    "prod",
    "pend",
    "prog",
    "cancelled",
    "fy1",
    "fy2",
    "bill",
    "conc",
    "race",
    "seller",
    "notcomp",
    "nodata",
    "changed",
  ]) {
    bk[key] = await freshBooking(f, key);
  }
  await confirm(bkOf("main").bookingId);
  await confirm(bkOf("prod").bookingId);
  await confirm(bkOf("prog").bookingId);
  await start(bkOf("prog").bookingId);
  const cancelled = await call(ctx.owner, "post", `${B}/${bkOf("cancelled").bookingId}/status`, {
    expectedVersion: 1,
    to: "CANCELLED",
    reason: "Customer withdrew the trip",
  });
  expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
  await confirm(bkOf("fy1").bookingId);
  await confirm(bkOf("fy2").bookingId);
  await confirm(bkOf("bill").bookingId);
  await confirm(bkOf("conc").bookingId);
  await confirm(bkOf("race").bookingId);
  await confirm(bkOf("seller").bookingId);
  await confirm(bkOf("notcomp").bookingId);
  await confirm(bkOf("nodata").bookingId);
  await confirm(bkOf("changed").bookingId);
}, 300_000);

afterAll(async () => {
  await ctx?.close();
});

// ---------------------------------------------------------------------------------------------------------
describe("GST registration address (D-092)", () => {
  it("only gst.edit may set it: a finance user without it is 403", async () => {
    const res = await call(finOwn, "put", `${REG}/${regId}/address`, {
      address: ADDRESS,
      reason: REASON,
    });
    expect(res.status).toBe(403);
  });

  it("the first address is set (200) and the registration view shows it; a PIN of 5 digits is 400", async () => {
    const bad = await ctx.owner.put(`${REG}/${regId}/address`, {
      address: { ...ADDRESS, pincode: "40300" },
      reason: REASON,
    });
    expect(bad.status).toBe(400);
    const res = await ctx.owner.put(`${REG}/${regId}/address`, {
      address: ADDRESS,
      reason: REASON,
    });
    expect(res.status).toBe(200);
    expect(res.body.address).toEqual(ADDRESS);
    const list = await ctx.owner.get(REG);
    const row = (list.body as { id: string; address: unknown }[]).find((r) => r.id === regId);
    expect(row?.address).toEqual(ADDRESS);
  });

  it("a second address keeps the history (two rows) and the latest one wins", async () => {
    const next = { line1: "7 Old Market", city: "Margao", pincode: "403601" };
    const res = await ctx.owner.put(`${REG}/${regId}/address`, { address: next, reason: REASON });
    expect(res.status).toBe(200);
    expect(res.body.address).toEqual({
      line1: "7 Old Market",
      line2: null,
      city: "Margao",
      pincode: "403601",
    });
    expect(
      await ctx.prisma.gstRegistrationAddress.count({ where: { gstRegistrationId: regId } }),
    ).toBe(2);
    // The address is audited with the reason.
    const audit = await ctx.prisma.auditLog.findMany({
      where: { action: "GST_REGISTRATION_ADDRESS_SET", entityId: regId },
    });
    expect(audit).toHaveLength(2);
    expect(audit[0]?.reason).toBe(REASON);
  });

  it("address rows are append-only: UPDATE, DELETE and TRUNCATE are refused by the database", async () => {
    await expect(
      ctx.prisma.$executeRawUnsafe(`UPDATE "GstRegistrationAddress" SET "city" = 'Nowhere'`),
    ).rejects.toThrow(/immutable/);
    await expect(
      ctx.prisma.$executeRawUnsafe(`DELETE FROM "GstRegistrationAddress"`),
    ).rejects.toThrow(/immutable/);
    await expect(ctx.prisma.$executeRawUnsafe(`TRUNCATE "GstRegistrationAddress"`)).rejects.toThrow(
      /immutable/,
    );
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("issuing a draft invoice", () => {
  it("a booking that is not confirmed is 422 booking_not_confirmed (nothing is numbered)", async () => {
    const res = await issue(acc, bkOf("pend").bookingId);
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe("booking_not_confirmed");
  });

  it("without sensitive.customer_payments every invoice route is 403 (the key is checked first)", async () => {
    const res = await issue(noSens, bkOf("main").bookingId);
    expect(res.status).toBe(403);
    expect(res.body.requiredPermission).toBe("sensitive.customer_payments");
    const list = await call(noSens, "get", INV);
    expect(list.status).toBe(403);
    expect(list.body.requiredPermission).toBe("sensitive.customer_payments");
  });

  it("the first invoice of a confirmed booking is a draft: 201, DINV/<fy>/0001, copied totals", async () => {
    const bookingId = bkOf("main").bookingId;
    const res = await issue(acc, bookingId);
    expect(res.status).toBe(201);
    expect(res.body.number).toBe(`DINV/${fyOf(kolkataDate(0))}/0001`);
    expect(res.body.draft).toBe(true);
    expect(res.body.documentTitle).toBe("Draft invoice — not a tax invoice");
    expect(res.body.status).toBe("ISSUED");
    expect(res.body.creditedPaise).toBe("0");
    expect(res.body.balancePaise).toBe(res.body.totals.totalPaise);
    expect(res.body.allowedActions).toEqual(["credit_note"]);
    expect(res.body.seller.gstin).toBe(GSTIN);
    // The latest address (set in the history test) is the one in use.
    expect(res.body.seller.address).toEqual({
      line1: "7 Old Market",
      line2: null,
      city: "Margao",
      pincode: "403601",
    });
    expect(res.body.buyer.billingAddress).toBeNull();
    inv.main = {
      id: res.body.id as string,
      number: res.body.number as string,
      total: BigInt(res.body.totals.totalPaise as string),
    };
    const booking = await ctx.prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
    expect(inv.main.total).toBe(booking.totalPaise);
  });

  it("the invoice copies the accepted quotation's stored lines and taxes exactly (no re-pricing)", async () => {
    const booking = await ctx.prisma.booking.findUniqueOrThrow({
      where: { id: bkOf("main").bookingId },
    });
    const version = await ctx.prisma.quotationVersion.findUniqueOrThrow({
      where: { id: booking.quotationVersionId },
    });
    const stored = decodeStoredEngine(version.engineResult);
    const res = await getInvoice(acc, inv.main?.id ?? "");
    expect(res.status).toBe(200);
    expect(res.body.lines).toHaveLength(stored.result.lines.length);
    stored.result.lines.forEach((l, i) => {
      const line = res.body.lines[i];
      expect(line.taxablePaise).toBe(l.sellExTaxPaise.toString());
      expect(line.taxPaise).toBe(l.customerTaxPaise.toString());
      expect(line.totalPaise).toBe(l.totalPaise.toString());
      expect(line.tax).toEqual(
        l.customerTax.map((t) => ({
          component: t.component,
          rateBps: t.rateBps,
          amountPaise: t.amountPaise.toString(),
        })),
      );
    });
    expect(res.body.totals.totalPaise).toBe(stored.result.totals.grandTotalPaise.toString());
    expect(res.body.supplyModel).toBe(stored.snapshot.supplyModel);
    expect(res.body.estimate).toBe(stored.estimate);
  });

  it("a second invoice for the same booking is 422 invoice_exists", async () => {
    const res = await issue(acc, bkOf("main").bookingId);
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe("invoice_exists");
  });

  it("a replay (same key and body) answers 200 with the same invoice; another body is 409 IDEMPOTENCY_CONFLICT", async () => {
    const key = randomUUID();
    const bookingId = bkOf("fy1").bookingId;
    const first = await call(acc, "post", `${B}/${bookingId}/invoices`, {
      idempotencyKey: key,
      invoiceDate: "2026-03-31",
    });
    expect(first.status).toBe(201);
    const replay = await call(acc, "post", `${B}/${bookingId}/invoices`, {
      idempotencyKey: key,
      invoiceDate: "2026-03-31",
    });
    expect(replay.status).toBe(200);
    expect(replay.body.id).toBe(first.body.id);
    const conflict = await call(acc, "post", `${B}/${bookingId}/invoices`, {
      idempotencyKey: key,
      invoiceDate: "2026-03-30",
    });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe("IDEMPOTENCY_CONFLICT");
    inv.fy1 = {
      id: first.body.id as string,
      number: first.body.number as string,
      total: BigInt(first.body.totals.totalPaise as string),
    };
  });

  it("the draft series: the 31 March invoice is in FY 2025-26 (0001); the 1 April invoice starts FY 2026-27 (0002)", async () => {
    expect(inv.fy1?.number).toBe("DINV/2025-26/0001");
    const res = await issue(acc, bkOf("fy2").bookingId, { invoiceDate: "2026-04-01" });
    expect(res.status).toBe(201);
    expect(res.body.number).toBe("DINV/2026-27/0002");
    inv.fy2 = {
      id: res.body.id as string,
      number: res.body.number as string,
      total: BigInt(res.body.totals.totalPaise),
    };
  });

  it("an invoice date in the future is 422 date_in_future", async () => {
    const res = await issue(acc, bkOf("bill").bookingId, { invoiceDate: kolkataDate(1) });
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe("date_in_future");
  });

  it("a customer with a GSTIN needs a billing address: 422 billing_address_required, then 201 with it", async () => {
    await ctx.prisma.customer.update({
      where: { id: bkOf("bill").customerId },
      data: { gstin: OTHER_GSTIN },
    });
    const without = await issue(acc, bkOf("bill").bookingId);
    expect(without.status).toBe(422);
    expect(ruleOf(without)).toBe("billing_address_required");
    const billing = { line1: "Plot 4", city: "Mumbai", stateCode: "27", pincode: "400001" };
    const res = await issue(acc, bkOf("bill").bookingId, { billingAddress: billing });
    expect(res.status).toBe(201);
    expect(res.body.buyer.gstin).toBe(OTHER_GSTIN);
    expect(res.body.buyer.billingAddress).toEqual({
      line1: "Plot 4",
      line2: null,
      city: "Mumbai",
      pincode: "400001",
      stateCode: "27",
    });
  });

  it("concurrent issues on one booking: exactly one invoice is issued, the other is 422 invoice_exists", async () => {
    const bookingId = bkOf("conc").bookingId;
    const [a, b] = await Promise.all([issue(acc, bookingId), issue(acc, bookingId)]);
    expect([a.status, b.status].sort()).toEqual([201, 422]);
    const loser = a.status === 422 ? a : b;
    expect(ruleOf(loser)).toBe("invoice_exists");
    expect(await ctx.prisma.invoice.count({ where: { bookingId } })).toBe(1);
  });

  it("the invoice PDF is application/pdf, with the draft title and the watermark on every page", async () => {
    const res = await download(acc, `${INV}/${inv.main?.id ?? ""}/pdf`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/application\/pdf/);
    const pages = pdfPages(res.body as Buffer);
    expect(pages.length).toBeGreaterThan(0);
    expect(pages.join(" ")).toContain("Draft invoice — not a tax invoice");
    for (const page of pages) expect(page).toContain(WATERMARK);
  });

  it("the list shows the invoices of the booking with status and balance", async () => {
    const res = await call(acc, "get", `${INV}?bookingId=${bkOf("main").bookingId}`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.items[0].id).toBe(inv.main?.id);
    expect(res.body.items[0].status).toBe("ISSUED");
    const filtered = await call(acc, "get", `${INV}?status=CREDITED`);
    expect(filtered.status).toBe(200);
    expect(filtered.body.items.every((i: { status: string }) => i.status === "CREDITED")).toBe(
      true,
    );
  });

  it("an invoice of another employee's booking (scope own) and of a foreign organisation is the identical 404", async () => {
    const id = inv.main?.id ?? "";
    const own = await getInvoice(finOwn, id);
    expect(own.status).toBe(404);
    const issueOwn = await issue(finOwn, bkOf("main").bookingId);
    expect(issueOwn.status).toBe(404);
    const foreign = await getInvoice(orgBFin, id);
    expect(foreign.status).toBe(404);
    const missing = await getInvoice(acc, NO_ID);
    expect(missing.status).toBe(404);
    const pdfForeign = await call(orgBFin, "get", `${INV}/${id}/pdf`);
    expect(pdfForeign.status).toBe(404);
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("credit notes", () => {
  it("a partial note of 1000 paise: 201 (the invoice), DCN/<fy>/0001, PARTIALLY_CREDITED, the balance reduced", async () => {
    const id = inv.main?.id ?? "";
    const res = await credit(acc, id);
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("PARTIALLY_CREDITED");
    expect(res.body.creditedPaise).toBe("1000");
    expect(res.body.balancePaise).toBe(((inv.main?.total ?? 0n) - 1000n).toString());
    const note = res.body.creditNotes[0];
    expect(note.number).toBe(`DCN/${fyOf(kolkataDate(0))}/0001`);
    expect(note.kind).toBe("PARTIAL");
    expect(note.totals.totalPaise).toBe("1000");
  });

  it("the partial note is split over the lines by allocateAcross over the remaining parts (exact to the paisa)", async () => {
    const detail = await getInvoice(acc, inv.main?.id ?? "");
    const lines = detail.body.lines as {
      taxablePaise: string;
      tax: { amountPaise: string }[];
    }[];
    const rows = lines.map((l) => [
      BigInt(l.taxablePaise),
      ...l.tax.map((t) => BigInt(t.amountPaise)),
    ]);
    const expected = allocateAcross(1000n, rows);
    const note = detail.body.creditNotes[0];
    expect(note.lines).toHaveLength(lines.length);
    note.lines.forEach(
      (
        nl: { taxablePaise: string; tax: { amountPaise: string }[]; totalPaise: string },
        i: number,
      ) => {
        expect(nl.taxablePaise).toBe((expected[i]?.[0] ?? 0n).toString());
        expect(nl.tax.map((t) => t.amountPaise)).toEqual(
          expected[i]?.slice(1).map((v) => v.toString()),
        );
        expect(nl.totalPaise).toBe((expected[i] ?? []).reduce((a, b) => a + b, 0n).toString());
      },
    );
    const sum = note.lines.reduce(
      (a: bigint, nl: { totalPaise: string }) => a + BigInt(nl.totalPaise),
      0n,
    );
    expect(sum).toBe(1000n);
    const parts = await ctx.prisma.creditNoteLine.findMany({
      where: { creditNote: { invoiceId: inv.main?.id ?? "" } },
    });
    expect(parts.every((p) => p.taxablePaise >= 0n && p.taxPaise >= 0n && p.totalPaise >= 0n)).toBe(
      true,
    );
  });

  it("a partial note above the balance is 422 exceeds_invoice_balance", async () => {
    const res = await credit(acc, inv.main?.id ?? "", { amountPaise: inv.main?.total.toString() });
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe("exceeds_invoice_balance");
  });

  it("a FULL note credits exactly the remaining balance: CREDITED, balance 0, no further action", async () => {
    const id = inv.main?.id ?? "";
    const res = await fullCredit(acc, id);
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("CREDITED");
    expect(res.body.balancePaise).toBe("0");
    expect(res.body.allowedActions).toEqual([]);
    const notes = res.body.creditNotes as { totals: { totalPaise: string }; number: string }[];
    expect(notes).toHaveLength(2);
    expect(notes[1]?.number).toBe(`DCN/${fyOf(kolkataDate(0))}/0002`);
    expect(notes[1]?.totals.totalPaise).toBe(((inv.main?.total ?? 0n) - 1000n).toString());
    const sum = notes.reduce((a, n) => a + BigInt(n.totals.totalPaise), 0n);
    expect(sum).toBe(inv.main?.total);
    const remaining = await ctx.prisma.creditNoteLine.count({
      where: { creditNote: { invoiceId: id } },
    });
    expect(remaining).toBeGreaterThan(0);
  });

  it("after a FULL credit the invoice is fully credited: a further note is 422 invoice_fully_credited", async () => {
    const res = await credit(acc, inv.main?.id ?? "", { amountPaise: "1" });
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe("invoice_fully_credited");
  });

  it("re-issue after a FULL credit takes the next number of the series (0005: the 422 and 409 issues took none)", async () => {
    const res = await issue(acc, bkOf("main").bookingId);
    expect(res.status).toBe(201);
    expect(res.body.number).toBe(`DINV/${fyOf(kolkataDate(0))}/0005`);
  });

  it("a note dated before its invoice is 422 date_before_invoice; the 31 March note is in FY 2025-26", async () => {
    const id = inv.fy1?.id ?? "";
    const before = await credit(acc, id, { noteDate: "2026-03-30" });
    expect(before.status).toBe(422);
    expect(ruleOf(before)).toBe("date_before_invoice");
    const future = await credit(acc, id, { noteDate: kolkataDate(1) });
    expect(future.status).toBe(422);
    expect(ruleOf(future)).toBe("date_in_future");
    const res = await fullCredit(acc, id, { noteDate: "2026-03-31" });
    expect(res.status).toBe(201);
    expect(res.body.creditNotes[0].number).toBe("DCN/2025-26/0001");
    expect(res.body.status).toBe("CREDITED");
  });

  it("a replay of a credit note answers 200 with the invoice; another body is 409 IDEMPOTENCY_CONFLICT", async () => {
    const id = inv.fy2?.id ?? "";
    const key = randomUUID();
    const first = await call(acc, "post", `${INV}/${id}/credit-notes`, {
      idempotencyKey: key,
      kind: "PARTIAL",
      amountPaise: "500",
      reason: REASON,
    });
    expect(first.status).toBe(201);
    const replay = await call(acc, "post", `${INV}/${id}/credit-notes`, {
      idempotencyKey: key,
      kind: "PARTIAL",
      amountPaise: "500",
      reason: REASON,
    });
    expect(replay.status).toBe(200);
    expect(replay.body.creditNotes).toHaveLength(1);
    const conflict = await call(acc, "post", `${INV}/${id}/credit-notes`, {
      idempotencyKey: key,
      kind: "PARTIAL",
      amountPaise: "501",
      reason: REASON,
    });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe("IDEMPOTENCY_CONFLICT");
  });

  it("two concurrent partial notes that together exceed the balance: exactly one succeeds", async () => {
    const issued = await issue(acc, bkOf("race").bookingId);
    expect(issued.status).toBe(201);
    const total = BigInt(issued.body.totals.totalPaise as string);
    inv.race = { id: issued.body.id as string, number: issued.body.number as string, total };
    const amount = String((total * 6n) / 10n);
    const [a, b] = await Promise.all([
      credit(acc, issued.body.id as string, { amountPaise: amount }),
      credit(acc, issued.body.id as string, { amountPaise: amount }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 422]);
    const loser = a.status === 422 ? a : b;
    expect(ruleOf(loser)).toBe("exceeds_invoice_balance");
    expect(
      await ctx.prisma.creditNote.count({ where: { invoiceId: issued.body.id as string } }),
    ).toBe(1);
  });

  it("the credit note PDF is application/pdf, with the draft title, the original invoice number and the reason", async () => {
    const note = await ctx.prisma.creditNote.findFirstOrThrow({
      where: { invoiceId: inv.main?.id ?? "", number: { startsWith: "DCN/" } },
      orderBy: { number: "asc" },
    });
    const res = await download(acc, `${API}/credit-notes/${note.id}/pdf`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/application\/pdf/);
    const pages = pdfPages(res.body as Buffer);
    const text = pages.join(" ").replace(/\s+/g, " ");
    expect(text).toContain("Draft credit note — not a tax document");
    expect(text).toContain(inv.main?.number ?? "");
    expect(text).toContain(REASON);
    for (const page of pages) expect(page).toContain(WATERMARK);
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("immutability and the database guards", () => {
  it("invoices, lines and notes refuse UPDATE, DELETE and TRUNCATE", async () => {
    await expect(
      ctx.prisma.$executeRawUnsafe(`UPDATE "Invoice" SET "totalPaise" = 1`),
    ).rejects.toThrow(/immutable/);
    await expect(ctx.prisma.$executeRawUnsafe(`DELETE FROM "InvoiceLine"`)).rejects.toThrow(
      /immutable/,
    );
    await expect(
      ctx.prisma.$executeRawUnsafe(`UPDATE "CreditNote" SET "reason" = 'x'`),
    ).rejects.toThrow(/immutable/);
    await expect(ctx.prisma.$executeRawUnsafe(`TRUNCATE "CreditNoteLine"`)).rejects.toThrow(
      /immutable/,
    );
  });

  it("the document counter only grows and is never deleted", async () => {
    await expect(
      ctx.prisma.$executeRawUnsafe(`UPDATE "DocumentCounter" SET "lastSeq" = 0`),
    ).rejects.toThrow(/only grows/);
    await expect(ctx.prisma.$executeRawUnsafe(`DELETE FROM "DocumentCounter"`)).rejects.toThrow(
      /never deleted/,
    );
  });

  it("a credit note above the invoice total is refused by the database (defence in depth)", async () => {
    const id = inv.race?.id ?? "";
    const seed = await ctx.prisma.creditNote.findFirstOrThrow({ where: { invoiceId: id } });
    await expect(
      ctx.prisma.creditNote.create({
        data: {
          organizationId: seed.organizationId,
          invoiceId: id,
          number: `DCN/2026-27/${randomUUID().slice(0, 8)}`,
          fy: "2026-27",
          noteDate: seed.noteDate,
          kind: "PARTIAL",
          reason: REASON,
          taxablePaise: 10n ** 12n,
          taxPaise: 0n,
          totalPaise: 10n ** 12n,
          idempotencyKey: randomUUID(),
          requestHash: seed.requestHash,
          issuedById: seed.issuedById,
        },
      }),
    ).rejects.toThrow(/cannot exceed the invoice total/);
  });

  it("an invoice cannot be non-draft while production invoicing is off", async () => {
    const src = await ctx.prisma.invoice.findFirstOrThrow({ where: { id: inv.main?.id ?? "" } });
    await expect(
      ctx.prisma.invoice.create({
        data: {
          ...src,
          sellerSnapshot: src.sellerSnapshot as Prisma.InputJsonValue,
          buyerSnapshot: src.buyerSnapshot as Prisma.InputJsonValue,
          id: randomUUID(),
          number: "INV/2026-27/9001",
          draft: false,
          idempotencyKey: randomUUID(),
        },
      }),
    ).rejects.toThrow(/production invoicing is off/);
  });
});

// ---------------------------------------------------------------------------------------------------------
/**
 * Test-only: the database refuses to enable production invoicing before CA sign-off (a trigger). The replica role
 * (one transaction) switches it on, so the production numbering branch can be exercised; it is switched off again.
 */
async function setProductionSwitch(organizationId: string, on: boolean): Promise<void> {
  await ctx.prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);
    await tx.$executeRawUnsafe(
      `UPDATE "FinancialSetting" SET "productionInvoicingEnabled" = ${on ? "true" : "false"} WHERE "organizationId" = '${organizationId}'`,
    );
  });
}

describe("the production switch (test-only: the CA has not signed off)", () => {
  it("with productionInvoicingEnabled on, an invoice is numbered INV/<fy>/ and is not a draft; off again, the next is a draft", async () => {
    await setProductionSwitch(ctx.orgA, true);
    try {
      const res = await issue(acc, bkOf("prod").bookingId);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.draft).toBe(false);
      expect(res.body.number).toBe(`INV/${fyOf(kolkataDate(0))}/0001`);
      const row = await ctx.prisma.invoice.findUniqueOrThrow({
        where: { id: res.body.id as string },
      });
      expect(row.draft).toBe(false);
      expect(row.number.startsWith("INV/")).toBe(true);
    } finally {
      await setProductionSwitch(ctx.orgA, false);
    }
  });
});

describe("booking status for invoicing", () => {
  it("a cancelled booking is 422 booking_not_confirmed, and an IN_PROGRESS booking can be invoiced (201)", async () => {
    const cancelledRes = await issue(acc, bkOf("cancelled").bookingId);
    expect(cancelledRes.status).toBe(422);
    expect(ruleOf(cancelledRes)).toBe("booking_not_confirmed");
    const progRes = await issue(acc, bkOf("prog").bookingId);
    expect(progRes.status, JSON.stringify(progRes.body)).toBe(201);
    expect(progRes.body.draft).toBe(true);
    expect(progRes.body.number).toMatch(/^DINV\/.+\/\d{4}$/);
  });
});

describe("registration rules (422)", () => {
  it("a seller without a GSTIN is 422 seller_details_incomplete; the registration is restored afterwards", async () => {
    await tamperRegistration(regId, `"gstin" = NULL`);
    try {
      const res = await issue(acc, bkOf("seller").bookingId);
      expect(res.status).toBe(422);
      expect(ruleOf(res)).toBe("seller_details_incomplete");
    } finally {
      await tamperRegistration(regId, `"gstin" = '${GSTIN}'`);
    }
  });

  it("a registration that is not REGULAR is 422 registration_not_supported", async () => {
    await tamperRegistration(regId, `"registrationType" = 'COMPOSITION'`);
    try {
      const res = await issue(acc, bkOf("notcomp").bookingId);
      expect(res.status).toBe(422);
      expect(ruleOf(res)).toBe("registration_not_supported");
    } finally {
      await tamperRegistration(regId, `"registrationType" = 'REGULAR'`);
    }
  });

  it("stored pricing missing (a version without engine output) is 422 pricing_missing", async () => {
    const booking = await ctx.prisma.booking.findUniqueOrThrow({
      where: { id: bkOf("nodata").bookingId },
    });
    // Test-only: the finalised-version CHECK and the immutability trigger are bypassed for this one version.
    const check = await ctx.prisma.$queryRawUnsafe<{ conname: string }[]>(
      `SELECT conname FROM pg_constraint WHERE conrelid = '"QuotationVersion"'::regclass AND pg_get_constraintdef(oid) LIKE '%engineResult%'`,
    );
    for (const c of check)
      await ctx.prisma.$executeRawUnsafe(
        `ALTER TABLE "QuotationVersion" DROP CONSTRAINT "${c.conname}"`,
      );
    await ctx.prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`);
      await tx.$executeRawUnsafe(
        `UPDATE "QuotationVersion" SET "engineResult" = NULL WHERE "id" = '${booking.quotationVersionId}'`,
      );
    });
    const res = await issue(acc, bkOf("nodata").bookingId);
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe("pricing_missing");
  });

  it("the default registration changed since the quotation: 422 registration_changed", async () => {
    await ctx.owner.post(`${REG}/${regId}/end`, { effectiveTo: "2026-12-01", reason: REASON });
    const next = await ctx.owner.post(REG, {
      gstin: OTHER_GSTIN,
      stateCode: "07",
      registrationType: "REGULAR",
      effectiveFrom: "2026-12-02",
      isDefault: true,
      reason: REASON,
    });
    expect(next.status).toBe(201);
    regTwoId = next.body.id as string;
    const res = await issue(acc, bkOf("changed").bookingId);
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe("registration_changed");
    expect(regTwoId).not.toBe(regId);
  });
});

describe("sensitive key on every route, and the audit trail", () => {
  it("every invoice route without sensitive.customer_payments is 403 (naming the key)", async () => {
    const id = inv.main?.id ?? "";
    const note = await ctx.prisma.creditNote.findFirstOrThrow({ where: { invoiceId: id } });
    const routes: [string, () => Promise<{ status: number; body: Record<string, unknown> }>][] = [
      ["GET /invoices", () => call(noSens, "get", INV)],
      ["GET /invoices/:id", () => getInvoice(noSens, id)],
      ["GET /invoices/:id/pdf", () => call(noSens, "get", `${INV}/${id}/pdf`)],
      ["POST /bookings/:id/invoices", () => issue(noSens, bkOf("main").bookingId)],
      ["POST /invoices/:id/credit-notes", () => credit(noSens, id)],
      [
        "GET /credit-notes/:id/pdf",
        () => call(noSens, "get", `${API}/credit-notes/${note.id}/pdf`),
      ],
    ];
    for (const [label, run] of routes) {
      const res = await run();
      expect(res.status, label).toBe(403);
      expect(res.body.requiredPermission, label).toBe("sensitive.customer_payments");
    }
  });

  it("every issued invoice and credit note is audited in the same organisation, with its number", async () => {
    const invoices = await ctx.prisma.invoice.findMany({ where: { organizationId: ctx.orgA } });
    const notes = await ctx.prisma.creditNote.findMany({ where: { organizationId: ctx.orgA } });
    const issuedRows = await ctx.prisma.auditLog.findMany({
      where: { organizationId: ctx.orgA, action: "INVOICE_ISSUED" },
    });
    const creditRows = await ctx.prisma.auditLog.findMany({
      where: { organizationId: ctx.orgA, action: "CREDIT_NOTE_ISSUED" },
    });
    expect(issuedRows.map((r) => r.entityId).sort()).toEqual(invoices.map((i) => i.id).sort());
    expect(creditRows.map((r) => r.entityId).sort()).toEqual(notes.map((n) => n.id).sort());
    const main = issuedRows.find((r) => r.entityId === inv.main?.id);
    expect(main?.after).toMatchObject({ number: inv.main?.number, draft: true });
    const sample = creditRows.find((r) => r.entityId === notes[0]?.id);
    expect(sample?.reason).toBe(REASON);
    expect(sample?.after).toMatchObject({ kind: expect.stringMatching(/FULL|PARTIAL/) });
  });
});

/** Financial year label of a calendar date, as the contract computes it. */
function fyOf(iso: string): string {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}
