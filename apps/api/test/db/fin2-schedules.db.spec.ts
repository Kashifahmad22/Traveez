/**
 * FIN-002-BE instalment schedules (D-080) on PostgreSQL through the real API (database ghar_fin2_be). Covers: the
 * append-only triggers and CHECKs (update, delete, truncate, gapless revisions, the reason, the instalment sum at
 * commit), the first schedule, a revision with a reason, the 409 stale revision, the 422 rules (total mismatch,
 * unchanged, cancelled), coverage through payments, pending money, refunds that reopen instalments, overdue in
 * Asia/Kolkata, the due list (overdue, upcoming, ordering, cursor pagination, cancelled and fully paid excluded,
 * scope), access (sensitive key, finance keys, record scope, organisation, default templates) and the audit rows.
 */
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATES } from "../../src/db/seed-data";
import { createEmployee, login } from "./support/fixtures";
import { API, call, g, setupCrm3, who, type Crm3Context } from "./support/crm4";
import { DATABASE_URL } from "./support/db";
import {
  approverGrants,
  B,
  COST_KEYS,
  costGrants,
  type Fixture,
  freshBooking,
  hotelRecord,
  kolkataDate,
  salesGrants,
  vehicleRecord,
} from "./support/fin1";
import type { Browser } from "./support/http";

const REASON = "FIN-002 test reason";
const DUE = `${API}/finance/instalments/due`;
const NO_BOOKING = "00000000-0000-7000-8000-000000000000";
const T = kolkataDate(0);
const day = (n: number) => kolkataDate(n);

let ctx: Crm3Context;
let f: Fixture;
/** Accounts (the default template): finance view, create, edit, approve and sensitive.customer_payments. */
let acc: Browser;
/** finance.view at scope all and the sensitive key; no edit. */
let finView: Browser;
/** finance view and edit at scope own, with the sensitive key (the sales bookings are not its own). */
let finOwn: Browser;
/** The Accounts template without sensitive.customer_payments. */
let noSens: Browser;
/** A finance user of organisation B (foreign-id checks). */
let orgBFin: Browser;
let salesExec: Browser;

interface Booking {
  bookingId: string;
  number: string;
  total: bigint;
}
const bk: Record<string, Booking> = {};
const BK = (k: string): Booking => {
  const b = bk[k];
  if (!b) throw new Error(`booking ${k} not set up`);
  return b;
};

const scheduleUrl = (id: string) => `${B}/${id}/schedule`;
const inst = (label: string, dueDate: string, amount: bigint | string | number) => ({
  label,
  dueDate,
  amountPaise: String(amount),
});
const putSchedule = (b: Browser, id: string, body: Record<string, unknown>) =>
  call(b, "put", scheduleUrl(id), body);
const getSchedule = (b: Browser, id: string) => call(b, "get", scheduleUrl(id));
const listOf = (b: Browser, query: string) => call(b, "get", `${DUE}?${query}`);
const ruleOf = (res: { body: Record<string, unknown> }) =>
  (res.body.fieldErrors as { code: string }[] | undefined)?.[0]?.code;

const received = (b: Browser, id: string, amount: bigint | string, paidOn = T) =>
  call(b, "post", `${B}/${id}/payments`, {
    idempotencyKey: randomUUID(),
    amountPaise: String(amount),
    method: "BANK_TRANSFER",
    status: "RECEIVED",
    paidOn,
  });
const pending = (b: Browser, id: string, amount: bigint | string) =>
  call(b, "post", `${B}/${id}/payments`, {
    idempotencyKey: randomUUID(),
    amountPaise: String(amount),
    method: "CHEQUE",
    status: "PENDING",
    paidOn: T,
    reference: "CHQ-0042",
  });
const confirm = (b: Browser, paymentId: string) =>
  call(b, "post", `${API}/payments/${paymentId}/confirm`, { receivedOn: T });
const refund = (b: Browser, paymentId: string, amount: bigint | string) =>
  call(b, "post", `${API}/payments/${paymentId}/refunds`, {
    kind: "REFUND",
    idempotencyKey: randomUUID(),
    amountPaise: String(amount),
    method: "UPI",
    returnedOn: T,
    reason: REASON,
  });

/** A schedule's instalments as the API shows them (current revision). */
type Shown = {
  seq: number;
  label: string;
  dueDate: string;
  amountPaise: string;
  coveredPaise: string;
  remainingPaise: string;
  state: string;
  isOverdue: boolean;
};
const shownOf = (body: Record<string, unknown>): Shown[] =>
  ((body.current as { instalments: Shown[] }).instalments ?? []) as Shown[];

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

/** Runs one statement or transaction against the database directly (triggers and CHECKs). */
async function withDb<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: DATABASE_URL });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

beforeAll(async () => {
  ctx = await setupCrm3({ SALES: salesGrants, APPROVER: approverGrants });
  const costs = await person("fin2-costs@ghar.test", "SALES", costGrants, [...COST_KEYS]);
  const accounts = template("Accounts");
  acc = await person("fin2-accounts@ghar.test", "ACCOUNTS", accounts.grants, accounts.sensitive);
  finView = await person(
    "fin2-view@ghar.test",
    "ACCOUNTS",
    [g("bookings", "view", "all"), g("finance", "view", "all"), g("customers", "view", "all")],
    ["sensitive.customer_payments"],
  );
  finOwn = await person(
    "fin2-own@ghar.test",
    "ACCOUNTS",
    [
      g("bookings", "view", "all"),
      g("finance", "view", "own"),
      g("finance", "edit", "own"),
      g("finance", "create", "own"),
      g("finance", "approve", "own"),
    ],
    ["sensitive.customer_payments"],
  );
  noSens = await person("fin2-nosens@ghar.test", "ACCOUNTS", accounts.grants, []);
  const sales = template("Sales Executive");
  salesExec = await person("fin2-sales@ghar.test", "SALES", sales.grants, []);

  await createEmployee(ctx.prisma, ctx.orgB, {
    email: "fin2-orgb@ghar-b.test",
    name: "Org B finance",
    departmentCode: "ACCOUNTS",
    grants: [
      g("bookings", "view", "all"),
      g("finance", "view", "all"),
      g("finance", "create", "all"),
      g("finance", "approve", "all"),
      g("finance", "edit", "all"),
    ],
    sensitive: ["sensitive.customer_payments"] as never,
  });
  orgBFin = await login(ctx.app, "fin2-orgb@ghar-b.test");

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
    costs: costs,
    approver: who(ctx, "APPROVER"),
    hotelId,
    vehicleId,
  };

  // Bookings: `main` (revisions), `pay` (coverage), `cancel` (cancelled), and the due-list set d*.
  for (const key of ["main", "pay", "cancel", "dA", "dB", "dC", "dD", "dE", "dF", "dG", "dH"]) {
    const b = await freshBooking(f, key);
    const t = await call(acc, "get", `${B}/${b.bookingId}/payments`);
    bk[key] = {
      bookingId: b.bookingId,
      number: b.number,
      total: BigInt(t.body.summary.totalPaise as string),
    };
  }
}, 600_000);

afterAll(async () => {
  await ctx?.close();
});

// ---------------------------------------------------------------------------------------------------------
// ---------------------------------------------------------------------------------------------------------
describe("setting a schedule (revisions, 409, 422, 400)", () => {
  it("GET before any schedule: no current revision, empty history, the total and today", async () => {
    const res = await getSchedule(acc, BK("main").bookingId);
    expect(res.status).toBe(200);
    expect(res.body.current).toBeNull();
    expect(res.body.history).toEqual([]);
    expect(res.body.totalPaise).toBe(BK("main").total.toString());
    expect(res.body.netReceivedPaise).toBe("0");
    expect(res.body.today).toBe(T);
    expect(res.body.canEdit).toBe(true);
  });

  it("the first schedule is revision 1 with no reason, all instalments UNPAID, and is audited", async () => {
    const total = BK("main").total;
    const adv = total / 3n;
    const res = await putSchedule(acc, BK("main").bookingId, {
      expectedRevision: 0,
      reason: "Ignored on the first schedule",
      instalments: [inst("Advance", day(5), adv), inst("Balance", day(20), total - adv)],
    });
    expect(res.status).toBe(200);
    expect(res.body.current.revision).toBe(1);
    expect(res.body.history).toHaveLength(1);
    expect(res.body.history[0].reason).toBeNull();
    expect(res.body.history[0].createdBy.name).toBeTruthy();
    const shown = shownOf(res.body);
    expect(shown.map((i) => [i.label, i.state, i.coveredPaise, i.isOverdue])).toEqual([
      ["Advance", "UNPAID", "0", false],
      ["Balance", "UNPAID", "0", false],
    ]);
    expect(res.body.current.overduePaise).toBe("0");
    expect(res.body.current.nextDue).toEqual({
      seq: 1,
      label: "Advance",
      dueDate: day(5),
      remainingPaise: adv.toString(),
    });

    const row = await ctx.prisma.auditLog.findFirst({
      where: {
        organizationId: ctx.orgA,
        action: "PAYMENT_SCHEDULE_SET",
        entityId: BK("main").bookingId,
      },
    });
    expect(row?.entityType).toBe("Booking");
    expect(row?.after).toEqual({ revision: 1 });
  });

  it("a later revision needs a reason and becomes the current one; history is newest first", async () => {
    const total = BK("main").total;
    const half = total / 2n;
    const res = await putSchedule(acc, BK("main").bookingId, {
      expectedRevision: 1,
      reason: "Customer moved the balance to day 30",
      instalments: [inst("Advance", day(5), half), inst("Balance", day(30), total - half)],
    });
    expect(res.status).toBe(200);
    expect(res.body.current.revision).toBe(2);
    expect(res.body.history.map((h: { revision: number }) => h.revision)).toEqual([2, 1]);
    expect(res.body.history[0].reason).toBe("Customer moved the balance to day 30");
    expect(res.body.history[1].reason).toBeNull();
    expect(res.body.history[0].instalments.map((i: { label: string }) => i.label)).toEqual([
      "Advance",
      "Balance",
    ]);
  });

  it("a stale expectedRevision is 409 VERSION_CONFLICT and nothing changes", async () => {
    const res = await putSchedule(acc, BK("main").bookingId, {
      expectedRevision: 1,
      reason: "Stale edit",
      instalments: [inst("Full", day(10), BK("main").total)],
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("VERSION_CONFLICT");
    const now = await getSchedule(acc, BK("main").bookingId);
    expect(now.body.current.revision).toBe(2);
  });

  it("a revision without a reason is refused by validation (400)", async () => {
    const res = await putSchedule(acc, BK("main").bookingId, {
      expectedRevision: 2,
      instalments: [inst("Full", day(10), BK("main").total)],
    });
    expect(res.status).toBe(400);
  });

  it("instalments that do not add up to the booking total are 422 schedule_total_mismatch", async () => {
    const res = await putSchedule(acc, BK("main").bookingId, {
      expectedRevision: 2,
      reason: "Off by one paisa",
      instalments: [inst("Full", day(10), BK("main").total - 1n)],
    });
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe("schedule_total_mismatch");
  });

  it("a revision identical to the current one is 422 schedule_unchanged", async () => {
    const cur = (await getSchedule(acc, BK("main").bookingId)).body.current.instalments as Shown[];
    const res = await putSchedule(acc, BK("main").bookingId, {
      expectedRevision: 2,
      reason: "Same as before",
      instalments: cur.map((i) => inst(i.label, i.dueDate, i.amountPaise)),
    });
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe("schedule_unchanged");
  });

  it("a cancelled booking takes no schedule change (422 booking_cancelled); its schedule shows no overdue", async () => {
    const id = BK("cancel").bookingId;
    const first = await putSchedule(acc, id, {
      expectedRevision: 0,
      instalments: [inst("Full", day(-2), BK("cancel").total)],
    });
    expect(first.status).toBe(200);
    const cancelled = await call(ctx.owner, "post", `${B}/${id}/status`, {
      expectedVersion: 1,
      to: "CANCELLED",
      reason: "Customer withdrew",
    });
    expect(cancelled.status).toBe(200);

    const edit = await putSchedule(acc, id, {
      expectedRevision: 1,
      reason: "After cancellation",
      instalments: [inst("Full", day(10), BK("cancel").total)],
    });
    expect(edit.status).toBe(422);
    expect(ruleOf(edit)).toBe("booking_cancelled");

    const res = await getSchedule(acc, id);
    expect(res.body.bookingStatus).toBe("CANCELLED");
    expect(res.body.canEdit).toBe(false);
    expect(res.body.current.revision).toBe(1);
    expect(res.body.current.overduePaise).toBe("0");
    expect(res.body.current.nextDue).toBeNull();
    expect(shownOf(res.body).every((i) => !i.isOverdue)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("coverage: payments, pending money, refunds, overdue in Asia/Kolkata", () => {
  let a1 = 0n;
  let a2 = 0n;
  let a3 = 0n;
  let p1 = "";
  let p2 = "";

  it("sets three instalments: one 10 days overdue, one 3 days overdue, one in 5 days", async () => {
    const total = BK("pay").total;
    a1 = total / 5n;
    a2 = total / 3n;
    a3 = total - a1 - a2;
    const res = await putSchedule(acc, BK("pay").bookingId, {
      expectedRevision: 0,
      instalments: [
        inst("Advance", day(-10), a1),
        inst("Second", day(-3), a2),
        inst("Balance", day(5), a3),
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.today).toBe(T);
    expect(res.body.current.overduePaise).toBe((a1 + a2).toString());
    expect(shownOf(res.body).map((i) => i.isOverdue)).toEqual([true, true, false]);
  });

  it("a PENDING payment never covers an instalment", async () => {
    const pend = await pending(acc, BK("pay").bookingId, a1);
    expect(pend.status).toBe(201);
    p1 = pend.body.id as string;
    const res = await getSchedule(acc, BK("pay").bookingId);
    expect(res.body.netReceivedPaise).toBe("0");
    expect(shownOf(res.body).map((i) => i.state)).toEqual(["UNPAID", "UNPAID", "UNPAID"]);
    expect(res.body.current.overduePaise).toBe((a1 + a2).toString());
    expect(res.body.current.nextDue.seq).toBe(1);
  });

  it("a confirmed payment covers the first instalment exactly", async () => {
    expect((await confirm(acc, p1)).status).toBe(200);
    const res = await getSchedule(acc, BK("pay").bookingId);
    expect(res.body.netReceivedPaise).toBe(a1.toString());
    const shown = shownOf(res.body);
    expect(shown[0]).toMatchObject({
      state: "PAID",
      coveredPaise: a1.toString(),
      remainingPaise: "0",
      isOverdue: false,
    });
    expect(shown[1]).toMatchObject({ state: "UNPAID", isOverdue: true });
    expect(res.body.current.overduePaise).toBe(a2.toString());
    expect(res.body.current.nextDue).toMatchObject({ seq: 2, remainingPaise: a2.toString() });
  });

  it("money received splits across instalments in due-date order; the rest is partly paid", async () => {
    const pay = await received(acc, BK("pay").bookingId, a2 + 500n);
    expect(pay.status).toBe(201);
    p2 = pay.body.id as string;
    const res = await getSchedule(acc, BK("pay").bookingId);
    const shown = shownOf(res.body);
    expect(shown.map((i) => i.state)).toEqual(["PAID", "PAID", "PARTIALLY_PAID"]);
    expect(shown[2]).toMatchObject({ coveredPaise: "500", remainingPaise: (a3 - 500n).toString() });
    expect(res.body.current.overduePaise).toBe("0");
    expect(res.body.current.nextDue).toMatchObject({
      seq: 3,
      remainingPaise: (a3 - 500n).toString(),
    });
  });

  it("a partial refund reopens the last instalment", async () => {
    expect((await refund(acc, p2, 500n)).status).toBe(201);
    const res = await getSchedule(acc, BK("pay").bookingId);
    expect(shownOf(res.body).map((i) => i.state)).toEqual(["PAID", "PAID", "UNPAID"]);
    expect(res.body.netReceivedPaise).toBe((a1 + a2).toString());
  });

  it("a refund of the rest reopens the second instalment, which is overdue again", async () => {
    expect((await refund(acc, p2, a2)).status).toBe(201);
    const res = await getSchedule(acc, BK("pay").bookingId);
    const shown = shownOf(res.body);
    expect(shown.map((i) => i.state)).toEqual(["PAID", "UNPAID", "UNPAID"]);
    expect(shown[1]).toMatchObject({
      coveredPaise: "0",
      remainingPaise: a2.toString(),
      isOverdue: true,
    });
    expect(res.body.current.overduePaise).toBe(a2.toString());
    expect(res.body.netReceivedPaise).toBe(a1.toString());
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("the due list", () => {
  /** The due-list items of the bookings this file created (other bookings may be due too). */
  const ours = new Set<string>();
  type Item = {
    bookingId: string;
    bookingNumber: string;
    seq: number;
    label: string;
    dueDate: string;
    remainingPaise: string;
    state: string;
    daysOverdue: number;
    customerName: string;
  };

  const mine = (items: Item[]) => items.filter((i) => ours.has(i.bookingId));
  const shape = (items: Item[]) =>
    items.map((i) => [i.bookingNumber, i.seq, i.dueDate, i.state, i.daysOverdue]);

  /** Every page of a due list, walked with the given page size. */
  async function walk(filter: string, limit: number, extra = ""): Promise<Item[]> {
    const out: Item[] = [];
    let cursor: string | null | undefined;
    for (let guard = 0; guard < 200; guard++) {
      const q = `filter=${filter}&limit=${limit}${extra}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const res = await listOf(acc, q);
      expect(res.status).toBe(200);
      out.push(...(res.body.items as Item[]));
      cursor = res.body.nextCursor as string | null;
      if (!cursor) return out;
    }
    throw new Error("cursor walk did not end");
  }

  beforeAll(async () => {
    for (const k of ["dA", "dB", "dC", "dD", "dE", "dF", "dG", "dH"]) ours.add(BK(k).bookingId);
    for (const k of ["main", "pay", "cancel"]) ours.add(BK(k).bookingId);
    // the booking numbers order the same-day and same-date items (asserted, not assumed)
    expect(BK("main").number < BK("pay").number).toBe(true);

    const sched = async (k: string, instalments: unknown[]) => {
      const res = await putSchedule(acc, BK(k).bookingId, { expectedRevision: 0, instalments });
      expect(res.status, k).toBe(200);
    };
    const tot = (k: string) => BK(k).total;

    // dA: two instalments on the same day, 5 days overdue (seq order within the day)
    const dAadv = (tot("dA") * 2n) / 5n;
    await sched("dA", [
      inst("Advance", day(-5), dAadv),
      inst("Balance", day(-5), tot("dA") - dAadv),
    ]);
    await sched("dB", [inst("Full", day(-5), tot("dB"))]);
    await sched("dC", [inst("Full", day(2), tot("dC"))]);
    await sched("dD", [inst("Full", day(7), tot("dD"))]);
    await sched("dE", [inst("Full", day(8), tot("dE"))]);
    await sched("dF", [inst("Full", day(-4), tot("dF"))]);
    await sched("dG", [inst("Full", day(-4), tot("dG"))]);
    await sched("dH", [inst("Full", day(-2), tot("dH"))]);

    // dF is paid in full; dG is cancelled; dH is a quarter paid
    expect((await received(acc, BK("dF").bookingId, tot("dF"))).status).toBe(201);
    expect((await received(acc, BK("dH").bookingId, tot("dH") / 4n)).status).toBe(201);
    const c = await call(ctx.owner, "post", `${B}/${BK("dG").bookingId}/status`, {
      expectedVersion: 1,
      to: "CANCELLED",
      reason: "Customer withdrew",
    });
    expect(c.status).toBe(200);

    // the booking numbers order the same-day items: dA is converted before dB (asserted, not assumed)
    expect(BK("dA").number < BK("dB").number).toBe(true);
  }, 120_000);

  it("the overdue list has every open overdue instalment, ordered by due date, booking number and seq", async () => {
    const res = await listOf(acc, "filter=overdue&limit=100");
    expect(res.status).toBe(200);
    expect(res.body.today).toBe(T);
    const items = mine(res.body.items as Item[]);
    const dA = BK("dA").number;
    const dB = BK("dB").number;
    const dH = BK("dH").number;
    const pay = BK("pay").number;
    // 5 days: dA (two instalments on the same day, seq order), dB; 3 days: pay's second instalment (its refunds
    // reopened it); 2 days: dH (a quarter paid). Same-date items order by booking number.
    expect(shape(items)).toEqual([
      [dA, 1, day(-5), "UNPAID", 5],
      [dA, 2, day(-5), "UNPAID", 5],
      [dB, 1, day(-5), "UNPAID", 5],
      [pay, 2, day(-3), "UNPAID", 3],
      [dH, 1, day(-2), "PARTIALLY_PAID", 2],
    ]);
    const dHItem = items.find((i) => i.bookingId === BK("dH").bookingId);
    expect(dHItem?.remainingPaise).toBe((BK("dH").total - BK("dH").total / 4n).toString());
  });

  it("an upcoming list shows instalments due today to 7 days ahead, and no overdue ones", async () => {
    const res = await listOf(acc, "filter=upcoming");
    expect(res.status).toBe(200);
    const items = mine(res.body.items as Item[]);
    // day 2: dC; day 5: main's first instalment and pay's last (main is converted first); day 7: dD
    expect(shape(items)).toEqual([
      [BK("dC").number, 1, day(2), "UNPAID", 0],
      [BK("main").number, 1, day(5), "UNPAID", 0],
      [BK("pay").number, 3, day(5), "UNPAID", 0],
      [BK("dD").number, 1, day(7), "UNPAID", 0],
    ]);
  });

  it("withinDays widens the upcoming window (day 8 is out at the default of 7)", async () => {
    const res = await listOf(acc, "filter=upcoming&withinDays=8");
    const items = mine(res.body.items as Item[]);
    expect(items.map((i) => i.dueDate)).toEqual([day(2), day(5), day(5), day(7), day(8)]);
  });

  it("the default filter is overdue", async () => {
    const res = await listOf(acc, "limit=100");
    expect(mine(res.body.items as Item[]).every((i) => i.dueDate < T)).toBe(true);
    expect(mine(res.body.items as Item[])).toHaveLength(5);
  });

  it("cancelled and fully paid bookings are excluded from both lists", async () => {
    const overdue = mine((await listOf(acc, "filter=overdue&limit=100")).body.items as Item[]);
    const upcoming = mine(
      (await listOf(acc, "filter=upcoming&withinDays=90")).body.items as Item[],
    );
    const ids = new Set([...overdue, ...upcoming].map((i) => i.bookingId));
    expect(ids.has(BK("dF").bookingId)).toBe(false);
    expect(ids.has(BK("dG").bookingId)).toBe(false);
  });

  it("cursor pagination returns the same items in the same order, and the last page has no cursor", async () => {
    const full = mine((await listOf(acc, "filter=overdue&limit=100")).body.items as Item[]);
    const paged = mine(await walk("overdue", 1));
    expect(shape(paged)).toEqual(shape(full));
    expect(paged.map((i) => `${i.bookingId}:${i.seq}`)).toEqual(
      full.map((i) => `${i.bookingId}:${i.seq}`),
    );
    const upcomingFull = mine(
      (await listOf(acc, "filter=upcoming&withinDays=8")).body.items as Item[],
    );
    const upcomingPaged = mine(await walk("upcoming", 1, "&withinDays=8"));
    expect(shape(upcomingPaged)).toEqual(shape(upcomingFull));
  });

  it("a malformed cursor is 400 invalid_cursor", async () => {
    const res = await listOf(acc, "filter=overdue&cursor=not-a-cursor");
    expect(res.status).toBe(400);
    expect(ruleOf(res)).toBe("invalid_cursor");
  });

  it("the due list audits the read with ids and codes only", async () => {
    const row = await ctx.prisma.auditLog.findFirst({
      where: { organizationId: ctx.orgA, action: "INSTALMENTS_DUE_VIEWED" },
      orderBy: { at: "desc" },
    });
    expect(row?.entityType).toBe("Organization");
    expect(row?.entityId).toBe(ctx.orgA);
    expect(JSON.stringify(row?.after ?? null)).not.toMatch(/amount|label/i);
  });

  it("finance with scope all sees the same items; the own-scope finance user sees none of them", async () => {
    const all = mine((await listOf(finView, "filter=overdue&limit=100")).body.items as Item[]);
    expect(all).toHaveLength(5);
    const own = mine((await listOf(finOwn, "filter=overdue&limit=100")).body.items as Item[]);
    expect(own).toEqual([]);
  });

  it("another organisation sees no items", async () => {
    const res = await listOf(orgBFin, "filter=overdue&limit=100");
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("access: sensitive key, finance keys, record scope, organisation", () => {
  it("every schedule route answers 403 without sensitive.customer_payments", async () => {
    const id = BK("main").bookingId;
    for (const res of [
      await getSchedule(noSens, id),
      await putSchedule(noSens, id, {
        expectedRevision: 2,
        reason: "No key",
        instalments: [inst("Full", day(10), BK("main").total)],
      }),
      await listOf(noSens, "filter=overdue"),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body.requiredPermission).toBe("sensitive.customer_payments");
    }
  });

  it("the sales role has no finance key: 403 on every schedule route", async () => {
    const id = BK("main").bookingId;
    expect((await getSchedule(salesExec, id)).status).toBe(403);
    expect((await listOf(salesExec, "filter=overdue")).status).toBe(403);
    const put = await putSchedule(salesExec, id, {
      expectedRevision: 2,
      reason: "Sales",
      instalments: [inst("Full", day(10), BK("main").total)],
    });
    expect(put.status).toBe(403);
    expect(put.body.requiredPermission).toBe("finance.edit");
  });

  it("finance.view without finance.edit reads but cannot set (403 naming finance.edit)", async () => {
    const id = BK("main").bookingId;
    expect((await getSchedule(finView, id)).status).toBe(200);
    const res = await putSchedule(finView, id, {
      expectedRevision: 2,
      reason: "View only",
      instalments: [inst("Full", day(10), BK("main").total)],
    });
    expect(res.status).toBe(403);
    expect(res.body.requiredPermission).toBe("finance.edit");
  });

  it("a booking outside the caller's scope is 404, exactly like a missing one", async () => {
    const id = BK("main").bookingId;
    const outside = await getSchedule(finOwn, id);
    const missing = await getSchedule(finOwn, NO_BOOKING);
    expect(outside.status).toBe(404);
    expect(missing.status).toBe(404);
    // identical answer: the correlation id is per request, everything else matches
    const without = (body: Record<string, unknown>) => {
      const copy = { ...body };
      delete copy.correlationId;
      return copy;
    };
    expect(without(outside.body)).toEqual(without(missing.body));
    const put = await putSchedule(finOwn, id, {
      expectedRevision: 2,
      reason: "Out of scope",
      instalments: [inst("Full", day(10), BK("main").total)],
    });
    expect(put.status).toBe(404);
  });

  it("a foreign organisation's booking is 404 on every schedule route", async () => {
    const id = BK("main").bookingId;
    expect((await getSchedule(orgBFin, id)).status).toBe(404);
    const put = await putSchedule(orgBFin, id, {
      expectedRevision: 2,
      reason: "Foreign",
      instalments: [inst("Full", day(10), BK("main").total)],
    });
    expect(put.status).toBe(404);
    expect((await getSchedule(acc, NO_BOOKING)).status).toBe(404);
  });

  it("nothing changed in the schedule by the refused writes", async () => {
    const res = await getSchedule(acc, BK("main").bookingId);
    expect(res.body.current.revision).toBe(2);
    expect(res.body.history).toHaveLength(2);
  });

  it("a schedule read is audited (PAYMENT_SCHEDULE_VIEWED, entity booking, no amounts)", async () => {
    const row = await ctx.prisma.auditLog.findFirst({
      where: {
        organizationId: ctx.orgA,
        action: "PAYMENT_SCHEDULE_VIEWED",
        entityId: BK("main").bookingId,
      },
    });
    expect(row?.entityType).toBe("Booking");
    expect(row?.after).toBeNull();
  });

  it("a schedule set is audited with ids and the revision number only", async () => {
    const rows = await ctx.prisma.auditLog.findMany({
      where: {
        organizationId: ctx.orgA,
        action: "PAYMENT_SCHEDULE_SET",
        entityId: BK("main").bookingId,
      },
      orderBy: { at: "asc" },
    });
    expect(rows.map((r) => r.after)).toEqual([{ revision: 1 }, { revision: 2 }]);
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("database immutability and CHECKs (triggers)", () => {
  it("refuses UPDATE and DELETE on revisions and instalments", async () => {
    const id = BK("main").bookingId;
    await expect(
      withDb((c) =>
        c.query(
          `UPDATE "PaymentScheduleRevision" SET "reason" = 'changed' WHERE "bookingId" = $1`,
          [id],
        ),
      ),
    ).rejects.toThrow(/append-only/);
    await expect(
      withDb((c) => c.query(`DELETE FROM "PaymentScheduleRevision" WHERE "bookingId" = $1`, [id])),
    ).rejects.toThrow(/append-only/);
    await expect(
      withDb((c) => c.query(`UPDATE "PaymentInstalment" SET "label" = 'changed'`)),
    ).rejects.toThrow(/append-only/);
    await expect(withDb((c) => c.query(`DELETE FROM "PaymentInstalment"`))).rejects.toThrow(
      /append-only/,
    );
  });

  it("refuses TRUNCATE on both tables", async () => {
    await expect(withDb((c) => c.query(`TRUNCATE "PaymentInstalment"`))).rejects.toThrow(
      /append-only/,
    );
    await expect(withDb((c) => c.query(`TRUNCATE "PaymentScheduleRevision"`))).rejects.toThrow();
  });

  it("refuses a revision that is not the next number of its booking", async () => {
    await expect(
      withDb((c) =>
        c.query(
          `INSERT INTO "PaymentScheduleRevision" ("id","organizationId","bookingId","revision","reason","createdById")
           SELECT $1::uuid, "organizationId", "id", 5, 'gap', "createdById" FROM "Booking" WHERE "id" = $2::uuid`,
          [randomUUID(), BK("main").bookingId],
        ),
      ),
    ).rejects.toThrow(/numbered 1, 2/);
  });

  it("refuses a later revision without a reason", async () => {
    await expect(
      withDb((c) =>
        c.query(
          `INSERT INTO "PaymentScheduleRevision" ("id","organizationId","bookingId","revision","reason","createdById")
           SELECT $1::uuid, "organizationId", "id", 2, NULL, "createdById" FROM "Booking" WHERE "id" = $2::uuid`,
          [randomUUID(), BK("cancel").bookingId],
        ),
      ),
    ).rejects.toThrow(/reason_check/);
  });

  it("refuses a revision whose instalments do not sum to the booking total (at commit)", async () => {
    const id = BK("main").bookingId;
    const total = BK("main").total;
    await expect(
      withDb(async (c) => {
        await c.query("BEGIN");
        const rev = randomUUID();
        await c.query(
          `INSERT INTO "PaymentScheduleRevision" ("id","organizationId","bookingId","revision","reason","createdById")
           SELECT $1::uuid, "organizationId", "id", 3, 'sum check', "createdById" FROM "Booking" WHERE "id" = $2::uuid`,
          [rev, id],
        );
        await c.query(
          `INSERT INTO "PaymentInstalment" ("id","organizationId","revisionId","seq","label","dueDate","amountPaise")
           SELECT $1::uuid, "organizationId", $2::uuid, 1, 'Short', DATE '2027-01-01', $3::bigint FROM "Booking" WHERE "id" = $4::uuid`,
          [randomUUID(), rev, (total - 1n).toString(), id],
        );
        await c.query("COMMIT");
      }),
    ).rejects.toThrow(/sum to the booking total/);
  });

  it("refuses a revision with no instalments (at commit)", async () => {
    const id = BK("main").bookingId;
    await expect(
      withDb(async (c) => {
        await c.query("BEGIN");
        await c.query(
          `INSERT INTO "PaymentScheduleRevision" ("id","organizationId","bookingId","revision","reason","createdById")
           SELECT $1::uuid, "organizationId", "id", 3, 'no lines', "createdById" FROM "Booking" WHERE "id" = $2::uuid`,
          [randomUUID(), id],
        );
        await c.query("COMMIT");
      }),
    ).rejects.toThrow(/sum to the booking total/);
  });
});
