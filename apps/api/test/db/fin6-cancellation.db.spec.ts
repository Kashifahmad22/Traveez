/**
 * FIN-006-BE cancellation settlement (D-094, FINANCIAL_AND_GST_RULES T12/T13) on PostgreSQL through the real API
 * (database f6_be). Covers: T12 (a reversal and a re-entry, four ledger rows), T13 end to end (charge, two
 * refunds to SETTLED, collection REFUNDED), CHARGE_DUE, revisions (expectedRevision, 409, history kept), the
 * append-only trigger and the revision and charge guards, the 422 rules (not cancelled, charge above the total,
 * refund cap, reversal still allowed), access (finance.approve, sensitive.customer_payments, scope, organisation,
 * missing id) and the audit row.
 *
 * Every booking is priced to exactly ₹60,000 (one TRANSPORT line of 6,000,000 paise, no markup), so the worked
 * examples use the amounts of T12 and T13 as written.
 */
import { randomUUID } from "node:crypto";
import { DEFAULT_TEMPLATES } from "../../src/db/seed-data";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEmployee, login } from "./support/fixtures";
import { API, call, g, setupCrm3, type Crm3Context, who } from "./support/crm4";
import {
  approverGrants,
  B,
  COST_KEYS,
  costGrants,
  type Fixture,
  freshBooking,
  hotelRecord,
  kolkataDate,
  keysOf,
  salesGrants,
  vehicleRecord,
} from "./support/fin1";
import type { Browser } from "./support/http";

const REASON = "FIN-006 test reason";
const NO_BOOKING = "00000000-0000-7000-8000-000000000000";
const TOTAL = 6_000_000n; // ₹60,000

/**
 * One TRANSPORT line priced so the customer total is exactly ₹60,000: GST at 5% is added on top, and
 * ₹57,142.86 × 1.05 rounds to ₹60,000.00 (the total is checked in beforeAll).
 */
const EXACT_60K = [
  {
    category: "TRANSPORT",
    description: "FIN-006 sedan",
    quantity: 1,
    unitCost: { currency: "INR", amountMinor: "5714286" },
    supplierTaxRuleCode: "SUP_CAB_5",
    supplierPriceIncludesTax: true,
    markup: { kind: "bps", bps: 0 },
  },
];

let ctx: Crm3Context;
let f: Fixture;
/** Accounts template: finance all (view, create, approve), sensitive.customer_payments. */
let acc: Browser;
/** finance view and approve at scope all, WITHOUT sensitive.customer_payments. */
let approveNoSens: Browser;
/** finance view and create at scope all, sensitive key, but no finance.approve. */
let createOnly: Browser;
/** Finance rights at scope own (the bookings are the sales executive's): every booking is out of scope. */
let finOwn: Browser;
/** A finance user of organisation B with every finance key. */
let orgBFin: Browser;

type Booking = { bookingId: string; number: string };
const bk: Record<string, Booking> = {};
const bkOf = (key: string): string => {
  const b = bk[key];
  if (!b) throw new Error(`booking ${key} not set up`);
  return b.bookingId;
};

const ruleOf = (res: { body: Record<string, unknown> }) =>
  (res.body.fieldErrors as { code: string }[] | undefined)?.[0]?.code;

const listOf = (b: Browser, bookingId: string) => call(b, "get", `${B}/${bookingId}/payments`);
const sumOf = async (b: Browser, bookingId: string) =>
  (await listOf(b, bookingId)).body.summary as Record<string, string>;

const settleUrl = (bookingId: string) => `${B}/${bookingId}/cancellation-settlement`;
const settle = (
  b: Browser,
  bookingId: string,
  body: { chargePaise: string; expectedRevision: number; reason?: string },
) =>
  call(b, "post", settleUrl(bookingId), {
    reason: REASON,
    ...body,
  });

/** A RECEIVED payment of `amount` paise, today, bank transfer. */
const received = (b: Browser, bookingId: string, amount: bigint | string | number) =>
  call(b, "post", `${B}/${bookingId}/payments`, {
    idempotencyKey: randomUUID(),
    amountPaise: String(amount),
    method: "BANK_TRANSFER",
    status: "RECEIVED",
    paidOn: kolkataDate(0),
  });

const refund = (b: Browser, paymentId: string, amount: bigint | string | number) =>
  call(b, "post", `${API}/payments/${paymentId}/refunds`, {
    kind: "REFUND",
    idempotencyKey: randomUUID(),
    amountPaise: String(amount),
    method: "UPI",
    returnedOn: kolkataDate(0),
    reason: REASON,
  });

const reverse = (b: Browser, paymentId: string) =>
  call(b, "post", `${API}/payments/${paymentId}/refunds`, {
    kind: "REVERSAL",
    idempotencyKey: randomUUID(),
    reason: REASON,
  });

const cancelBooking = (bookingId: string) =>
  call(ctx.owner, "post", `${B}/${bookingId}/status`, {
    expectedVersion: 1,
    to: "CANCELLED",
    reason: "Customer cancelled the trip",
  });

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
  const accounts = DEFAULT_TEMPLATES.find((t) => t.name === "Accounts");
  if (!accounts) throw new Error("no default template Accounts");
  acc = await person("fin6-accounts@ghar.test", "ACCOUNTS", accounts.grants, accounts.sensitive);
  approveNoSens = await person("fin6-nosens@ghar.test", "ACCOUNTS", [
    g("bookings", "view", "all"),
    g("finance", "view", "all"),
    g("finance", "approve", "all"),
    g("customers", "view", "all"),
  ]);
  createOnly = await person(
    "fin6-create@ghar.test",
    "ACCOUNTS",
    [
      g("bookings", "view", "all"),
      g("finance", "view", "all"),
      g("finance", "create", "all"),
      g("customers", "view", "all"),
    ],
    ["sensitive.customer_payments"],
  );
  finOwn = await person(
    "fin6-own@ghar.test",
    "ACCOUNTS",
    [
      g("bookings", "view", "all"),
      g("finance", "view", "own"),
      g("finance", "create", "own"),
      g("finance", "approve", "own"),
    ],
    ["sensitive.customer_payments"],
  );

  // Organisation B: a finance user with every finance key and the sensitive key (foreign-id checks).
  await createEmployee(ctx.prisma, ctx.orgB, {
    email: "fin6-orgb@ghar-b.test",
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
  orgBFin = await login(ctx.app, "fin6-orgb@ghar-b.test");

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
  // Pricing needs the cost keys (the quotation is priced by the costing role, as in the FIN-001 spec).
  const costs = await person("fin6-costs@ghar.test", "SALES", costGrants, [...COST_KEYS]);
  f = {
    ctx,
    sales: who(ctx, "SALES"),
    costs,
    approver: who(ctx, "APPROVER"),
    hotelId,
    vehicleId,
  };
  for (const key of ["t12", "t13", "ch", "cap", "nc"]) {
    const b = await freshBooking(f, key, EXACT_60K);
    bk[key] = { bookingId: b.bookingId, number: b.number };
    const total = BigInt((await sumOf(acc, b.bookingId)).totalPaise ?? "0");
    if (total !== TOTAL) throw new Error(`${key}: total ${total} is not ₹60,000`);
  }
}, 300_000);

afterAll(async () => {
  await ctx?.close();
});

// ---------------------------------------------------------------------------------------------------------
describe("T12: a reversal and a re-entry (₹60,000 booking)", () => {
  let p2 = "";

  beforeAll(async () => {
    const id = bkOf("t12");
    expect((await received(acc, id, 2_000_000n)).status).toBe(201); // P1 ₹20,000
    const r2 = await received(acc, id, 2_500_000n); // P2 ₹25,000 (wrong)
    expect(r2.status).toBe(201);
    p2 = r2.body.id as string;
    expect((await reverse(acc, p2)).status).toBe(201);
    expect((await received(acc, id, 1_500_000n)).status).toBe(201); // P3 ₹15,000 (the right amount)
  });

  it("outstanding ₹25,000, PARTIALLY_PAID; the ledger holds the three payments and the reversal", async () => {
    const res = await listOf(acc, bkOf("t12"));
    expect(res.status).toBe(200);
    expect(res.body.summary).toMatchObject({
      receivedPaise: "6000000",
      reversedPaise: "2500000",
      netReceivedPaise: "3500000",
      outstandingPaise: "2500000",
      status: "PARTIALLY_PAID",
    });
    // Four ledger rows: three CustomerPayment rows (P1, P2, P3) and one CustomerPaymentReturn (the reversal of P2).
    const payments = res.body.payments as { returns: { kind: string }[] }[];
    expect(payments).toHaveLength(3);
    const returns = payments.flatMap((p) => p.returns);
    expect(returns.map((r) => r.kind)).toEqual(["REVERSAL"]);
    expect(payments.length + returns.length).toBe(4);
    expect(res.body.cancellation).toBeNull();
    expect(res.body.canSettleCancellation).toBe(false);
  });
});

describe("T13 end to end: charge ₹10,000, refund ₹35,000 in two refunds", () => {
  let p1 = "";
  let p2 = "";

  beforeAll(async () => {
    const id = bkOf("t13");
    const r1 = await received(acc, id, 2_000_000n);
    const r2 = await received(acc, id, 2_500_000n);
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    p1 = r1.body.id as string;
    p2 = r2.body.id as string;
    expect((await cancelBooking(id)).status).toBe(200);
  });

  it("the cancelled booking takes the charge as revision 1: REFUND_DUE ₹35,000, nothing outstanding", async () => {
    const res = await settle(acc, bkOf("t13"), { chargePaise: "1000000", expectedRevision: 0 });
    expect(res.status).toBe(201);
    expect(res.body.bookingStatus).toBe("CANCELLED");
    expect(res.body.cancellation).toMatchObject({
      revision: 1,
      chargePaise: "1000000",
      retainedPaise: "1000000",
      refundDuePaise: "3500000",
      chargeDuePaise: "0",
      status: "REFUND_DUE",
      reason: REASON,
      setBy: { name: "fin6-accounts" },
    });
    expect(res.body.cancellation.setAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(res.body.summary).toMatchObject({
      netReceivedPaise: "4500000",
      outstandingPaise: "0",
      status: "PARTIALLY_PAID",
    });
    expect(res.body.canSettleCancellation).toBe(true);
  });

  it("a refund of ₹25,000 leaves ₹10,000 refund due; the collection status is REFUNDED", async () => {
    expect((await refund(acc, p2, 2_500_000n)).status).toBe(201);
    const res = await listOf(acc, bkOf("t13"));
    expect(res.body.cancellation).toMatchObject({
      revision: 1,
      retainedPaise: "1000000",
      refundDuePaise: "1000000",
      chargeDuePaise: "0",
      status: "REFUND_DUE",
    });
    expect(res.body.summary).toMatchObject({
      netReceivedPaise: "2000000",
      refundedPaise: "2500000",
      outstandingPaise: "0",
      status: "REFUNDED",
    });
  });

  it("the second refund of ₹10,000 settles: SETTLED, netReceived ₹10,000, outstanding 0, status REFUNDED", async () => {
    expect((await refund(acc, p1, 1_000_000n)).status).toBe(201);
    const res = await listOf(acc, bkOf("t13"));
    expect(res.body.cancellation).toMatchObject({
      revision: 1,
      chargePaise: "1000000",
      retainedPaise: "1000000",
      refundDuePaise: "0",
      chargeDuePaise: "0",
      status: "SETTLED",
    });
    expect(res.body.summary).toMatchObject({
      receivedPaise: "4500000",
      refundedPaise: "3500000",
      netReceivedPaise: "1000000",
      outstandingPaise: "0",
      status: "REFUNDED",
    });
  });
});

describe("CHARGE_DUE and revisions (₹20,000 kept on a ₹60,000 booking)", () => {
  beforeAll(async () => {
    const id = bkOf("ch");
    expect((await received(acc, id, 2_000_000n)).status).toBe(201);
    expect((await cancelBooking(id)).status).toBe(200);
  });

  it("a charge above the total is 422 charge_exceeds_total (nothing is written)", async () => {
    const res = await settle(acc, bkOf("ch"), {
      chargePaise: "6000001",
      expectedRevision: 0,
    });
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe("charge_exceeds_total");
    expect((await listOf(acc, bkOf("ch"))).body.cancellation).toBeNull();
  });

  it("a charge of ₹30,000 on ₹20,000 kept is CHARGE_DUE ₹10,000; status PARTIALLY_PAID", async () => {
    const res = await settle(acc, bkOf("ch"), { chargePaise: "3000000", expectedRevision: 0 });
    expect(res.status).toBe(201);
    expect(res.body.cancellation).toMatchObject({
      revision: 1,
      retainedPaise: "2000000",
      refundDuePaise: "0",
      chargeDuePaise: "1000000",
      status: "CHARGE_DUE",
    });
    expect(res.body.summary.status).toBe("PARTIALLY_PAID");
  });

  it("a stale expectedRevision is 409 VERSION_CONFLICT and nothing changes", async () => {
    const stale = await settle(acc, bkOf("ch"), { chargePaise: "2000000", expectedRevision: 0 });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("VERSION_CONFLICT");
    expect((await listOf(acc, bkOf("ch"))).body.cancellation.revision).toBe(1);
  });

  it("a second revision with expectedRevision 1 is SETTLED; the first revision stays as history", async () => {
    const res = await settle(acc, bkOf("ch"), { chargePaise: "2000000", expectedRevision: 1 });
    expect(res.status).toBe(201);
    expect(res.body.cancellation).toMatchObject({
      revision: 2,
      chargePaise: "2000000",
      retainedPaise: "2000000",
      chargeDuePaise: "0",
      status: "SETTLED",
    });
    const rows = await ctx.prisma.cancellationSettlement.findMany({
      where: { bookingId: bkOf("ch") },
      orderBy: { revision: "asc" },
    });
    expect(rows.map((r) => [r.revision, r.chargePaise.toString()])).toEqual([
      [1, "3000000"],
      [2, "2000000"],
    ]);
  });

  it("a third write against the old expectedRevision 1 is 409 again", async () => {
    const res = await settle(acc, bkOf("ch"), { chargePaise: "0", expectedRevision: 1 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("VERSION_CONFLICT");
  });

  it("the database refuses UPDATE, DELETE and an out-of-order revision (append-only, gapless)", async () => {
    const id = bkOf("ch");
    await expect(
      ctx.prisma
        .$executeRaw`UPDATE "CancellationSettlement" SET "reason" = 'changed later' WHERE "bookingId" = ${id}::uuid`,
    ).rejects.toThrow(/append-only/);
    await expect(
      ctx.prisma.$executeRaw`DELETE FROM "CancellationSettlement" WHERE "bookingId" = ${id}::uuid`,
    ).rejects.toThrow(/append-only/);
    await expect(
      ctx.prisma.$executeRaw`INSERT INTO "CancellationSettlement"
        ("id", "organizationId", "bookingId", "revision", "chargePaise", "reason", "setById")
        SELECT gen_random_uuid(), "organizationId", "bookingId", 9, 0, 'gap in numbers', "setById"
          FROM "CancellationSettlement" WHERE "bookingId" = ${id}::uuid AND "revision" = 1`,
    ).rejects.toThrow(/numbered 1, 2/);
    expect(await ctx.prisma.cancellationSettlement.count({ where: { bookingId: id } })).toBe(2);
  });

  it("the audit row holds the revision and the charge (BOOKING_CANCELLATION_SETTLED)", async () => {
    const rows = await ctx.prisma.auditLog.findMany({
      where: { action: "BOOKING_CANCELLATION_SETTLED", entityId: bkOf("ch") },
      orderBy: { id: "asc" },
    });
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.after)).toEqual([
      { revision: 1, chargePaise: "3000000", reason: REASON },
      { revision: 2, chargePaise: "2000000", reason: REASON },
    ]);
  });
});

describe("rules: not cancelled, bad body", () => {
  it("a booking that is not CANCELLED is 422 booking_not_cancelled; no settlement, canSettle false", async () => {
    const res = await settle(acc, bkOf("nc"), { chargePaise: "0", expectedRevision: 0 });
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe("booking_not_cancelled");
    const view = await listOf(acc, bkOf("nc"));
    expect(view.body.cancellation).toBeNull();
    expect(view.body.canSettleCancellation).toBe(false);
  });

  it("a fractional or negative charge and a missing reason are 400 (validation)", async () => {
    expect(
      (await settle(acc, bkOf("nc"), { chargePaise: "1.5", expectedRevision: 0 })).status,
    ).toBe(400);
    expect((await settle(acc, bkOf("nc"), { chargePaise: "-1", expectedRevision: 0 })).status).toBe(
      400,
    );
    const noReason = await call(acc, "post", settleUrl(bkOf("nc")), {
      chargePaise: "0",
      expectedRevision: 0,
    });
    expect(noReason.status).toBe(400);
  });
});

describe("refund cap: a refund may not take net received below the charge", () => {
  let p1 = "";
  let p2 = "";
  let p3 = "";

  beforeAll(async () => {
    const id = bkOf("cap");
    p1 = (await received(acc, id, 2_000_000n)).body.id as string;
    p2 = (await received(acc, id, 2_500_000n)).body.id as string;
    p3 = (await received(acc, id, 500_000n)).body.id as string;
    expect((await cancelBooking(id)).status).toBe(200);
    expect((await settle(acc, id, { chargePaise: "1000000", expectedRevision: 0 })).status).toBe(
      201,
    );
  });

  it("a refund that leaves net below the ₹10,000 charge is 422 exceeds_refund_due", async () => {
    expect((await refund(acc, p2, 2_500_000n)).status).toBe(201); // net ₹25,000
    const res = await refund(acc, p1, 2_000_000n); // would leave ₹5,000
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe("exceeds_refund_due");
  });

  it("a refund down to exactly the charge is allowed", async () => {
    expect((await refund(acc, p1, 1_500_000n)).status).toBe(201); // net ₹10,000 = the charge
    const view = await listOf(acc, bkOf("cap"));
    expect(view.body.cancellation.status).toBe("SETTLED");
  });

  it("a reversal of a wrong entry is still allowed, even below the charge (CHARGE_DUE)", async () => {
    expect((await reverse(acc, p3)).status).toBe(201); // net ₹10,000 → ₹5,000, below the ₹10,000 charge
    const view = await listOf(acc, bkOf("cap"));
    expect(view.body.summary.netReceivedPaise).toBe("500000");
    expect(view.body.cancellation).toMatchObject({
      chargeDuePaise: "500000",
      status: "CHARGE_DUE",
    });
  });

  it("with the charge in place the refund cap applies to the rest too: 422 exceeds_refund_due", async () => {
    // P1 still has ₹5,000 refundable; net ₹10,000 − ₹5,000 would be below the ₹10,000 charge.
    const res = await refund(acc, p1, 500_000n);
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe("exceeds_refund_due");
  });
});

describe("access: sensitive key, scope, organisation", () => {
  it("finance.approve without sensitive.customer_payments is 403 naming the key", async () => {
    const res = await settle(approveNoSens, bkOf("t13"), { chargePaise: "0", expectedRevision: 1 });
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).toContain("sensitive.customer_payments");
  });

  it("finance.create alone (no finance.approve) is 403 on the settlement route", async () => {
    const res = await settle(createOnly, bkOf("t13"), { chargePaise: "0", expectedRevision: 1 });
    expect(res.status).toBe(403);
  });

  it("finance.approve at scope own: another employee's booking is 404", async () => {
    const res = await settle(finOwn, bkOf("t13"), { chargePaise: "0", expectedRevision: 1 });
    expect(res.status).toBe(404);
  });

  it("another organisation and a missing booking are the same 404", async () => {
    expect(
      (await settle(orgBFin, bkOf("t13"), { chargePaise: "0", expectedRevision: 1 })).status,
    ).toBe(404);
    expect((await settle(acc, NO_BOOKING, { chargePaise: "0", expectedRevision: 0 })).status).toBe(
      404,
    );
  });

  it("the payments view of a user without finance.approve has canSettleCancellation false", async () => {
    const res = await listOf(createOnly, bkOf("t13"));
    expect(res.status).toBe(200);
    expect(res.body.canSettleCancellation).toBe(false);
    expect(res.body.cancellation).not.toBeNull();
  });

  it("the booking view carries no cancellation key (leak guard)", async () => {
    const res = await acc.get(`${B}/${bkOf("t13")}`);
    expect(res.status).toBe(200);
    expect(
      keysOf(res.body).filter((k) => /settlement|canSettle|refundDue|retained/i.test(k)),
    ).toEqual([]);
  });
});
