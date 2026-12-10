/**
 * FIN-003-BE payment reminder tasks (D-082) on PostgreSQL through the real API. Covers: the database rules (CHECKs
 * per task type, the booking link and creator rules, the one-reminder key, append-only reminders, the reminder
 * task guard, the settings ranges); planning by day (BEFORE_DUE on the right day only, AFTER_DUE with catch-up,
 * the overdue reminder superseding the before-due one, idempotency, concurrent runs); assignment (booking owner,
 * organisation owner fallbacks); closing (paid, cancelled, schedule changed, a refund does not recreate); the
 * per-write hooks in the same request; the task API (system-managed PATCH 422, scope before state, lifecycle,
 * booking link visibility, bookingId filter, no amounts anywhere); the daily job; and the settings (defaults,
 * first save, 409, 403, 400, audit, switching a kind off). The settings tests change the organisation's offsets,
 * so they run last.
 *
 * Planning days are offsets from the real Asia/Kolkata today (kolkataDate). The API's own writes plan for the real
 * today; the tests call the sync directly for the other days.
 */
import { randomUUID } from "node:crypto";
import { paymentReminderTitle, REMINDER_CLOSE_REASON_TEXT } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_TEMPLATES } from "../../src/db/seed-data";
import { PaymentReminderJob } from "../../src/reminders/payment-reminder.job";
import { ReminderSyncService } from "../../src/reminders/reminder-sync.service";
import { createEmployee, login } from "./support/fixtures";
import { API, call, g, keysDeep, setupCrm3, who, type Crm3Context } from "./support/crm4";
import { rawQuery } from "./support/db";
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

const T = (offset: number) => kolkataDate(offset);
const LABEL1 = "First instalment";
const LABEL2 = "Balance";
const REASON = "FIN-003 test reason";
const TASKS = `${API}/tasks`;
const SETTINGS = `${API}/settings/payment-reminders`;
const SCHED = (id: string) => `${B}/${id}/schedule`;
const AMOUNT_KEY = /amount|paise|total|margin|cost|price|rate|receiv|refund|outstanding|revenue/i;

/** Follow-up grants (the assignee of a reminder must hold followups.view). */
const FU = [
  g("followups", "view", "all"),
  g("followups", "create", "all"),
  g("followups", "edit", "all"),
  g("followups", "delete", "all"),
  g("followups", "assign", "all"),
];

let ctx: Crm3Context;
let f: Fixture;
/** Accounts (default template): finance view, create, edit, approve and sensitive.customer_payments. */
let acc: Browser;
/** Finance reach without bookings.view: booking links shown through D-079 only. */
let finReach: Browser;
/** Organisation owner employee id (fallback assignee). */
let ownerEmp: string;

interface Bk {
  id: string;
  number: string;
  total: bigint;
  a1: bigint;
  a2: bigint;
}

const bk: Record<string, Bk> = {};
const BK = (k: string): Bk => {
  const b = bk[k];
  if (!b) throw new Error(`booking ${k} not set up`);
  return b;
};

const T0 = () => T(0);

/** Creates a converted booking owned by `sales`, with two instalments due at offsets d1 and d2 (from today). */
async function bookingFor(name: string, sales: string, d1: number, d2: number): Promise<Bk> {
  const fx: Fixture = { ...f, sales: who(ctx, sales) };
  const created = await freshBooking(fx, name);
  const shown = await call(acc, "get", SCHED(created.bookingId));
  const total = BigInt(shown.body.totalPaise as string);
  const a1 = total / 2n;
  const a2 = total - a1;
  const put = await call(acc, "put", SCHED(created.bookingId), {
    expectedRevision: 0,
    instalments: [
      { label: LABEL1, dueDate: T(d1), amountPaise: a1.toString() },
      { label: LABEL2, dueDate: T(d2), amountPaise: a2.toString() },
    ],
  });
  if (put.status !== 200)
    throw new Error(`schedule failed ${put.status} ${JSON.stringify(put.body)}`);
  return { id: created.bookingId, number: created.number, total, a1, a2 };
}

/** A value that must exist (a found row). */
function must<T>(x: T | undefined): T {
  if (x === undefined) throw new Error("expected a row");
  return x;
}

/** The element at `i` (default the first); a missing element is a test failure, not undefined. */
function at<T>(xs: readonly T[], i = 0): T {
  const x = xs[i];
  if (x === undefined) throw new Error(`expected element ${i} of ${xs.length}`);
  return x;
}

/** The reminders of a booking, by seq then kind, with their tasks. */
async function remindersOf(bookingId: string) {
  const rows = await ctx.prisma.paymentReminder.findMany({
    where: { bookingId },
    include: { task: true },
  });
  return rows
    .map((r) => ({
      seq: r.seq,
      kind: r.kind,
      dueDate: r.dueDate.toISOString().slice(0, 10),
      taskId: r.taskId,
      task: r.task,
    }))
    .sort((x, y) => x.seq - y.seq || x.kind.localeCompare(y.kind));
}

/** Runs the sync for a booking as if it were `offset` days from today (Asia/Kolkata). */
const planAt = (bookingId: string, offset: number) =>
  ctx.prisma.$transaction((tx) =>
    ctx.app.get(ReminderSyncService).syncBooking(tx, ctx.orgA, bookingId, T(offset)),
  );

const received = (b: Browser, id: string, amount: bigint, paidOn = T0()) =>
  call(b, "post", `${B}/${id}/payments`, {
    idempotencyKey: randomUUID(),
    amountPaise: amount.toString(),
    method: "BANK_TRANSFER",
    status: "RECEIVED",
    paidOn,
  });

const ruleOf = (res: { body: Record<string, unknown> }) =>
  (res.body.fieldErrors as { code: string }[] | undefined)?.[0]?.code;

const empIdOf = async (key: string) => ctx.people[key]?.employeeId ?? "";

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

beforeAll(async () => {
  ctx = await setupCrm3({
    SALES: salesGrants,
    SALES_FU: [...salesGrants, ...FU],
    SALES_OFF: [...salesGrants, ...FU],
    // CRM-6 (D-083): a leaver whose reminders are handed over, and a target who sees customers and
    // enquiries but holds no bookings.view.
    SALES_LEAVER: [...salesGrants, ...FU],
    TARGET_NOBOOK: [
      g("customers", "view", "all"),
      g("enquiries", "view", "all"),
      g("followups", "view", "all"),
    ],
    VIEWER: [g("customers", "view", "all"), g("followups", "view", "all")],
    OWN_EDIT: [
      g("customers", "view", "all"),
      g("followups", "view", "own"),
      g("followups", "edit", "own"),
    ],
  });
  const accounts = template("Accounts");
  acc = await person("fin3-accounts@ghar.test", "ACCOUNTS", accounts.grants, accounts.sensitive);
  finReach = await person(
    "fin3-reach@ghar.test",
    "ACCOUNTS",
    [g("finance", "view", "all"), g("customers", "view", "all"), g("followups", "view", "all")],
    ["sensitive.customer_payments"],
  );
  ownerEmp = (
    await ctx.prisma.employee.findFirstOrThrow({
      where: { organizationId: ctx.orgA, user: { ownedOrganization: { is: { id: ctx.orgA } } } },
      select: { id: true },
    })
  ).id;

  const reg = await ctx.owner.post(`${API}/gst-registrations`, {
    gstin: "07ABCDE1234F1Z5",
    stateCode: "07",
    registrationType: "REGULAR",
    effectiveFrom: "2026-04-01",
    isDefault: true,
    reason: REASON,
  });
  if (reg.status !== 201) throw new Error(`gst failed ${reg.status} ${JSON.stringify(reg.body)}`);

  f = {
    ctx,
    sales: who(ctx, "SALES_FU"),
    costs: await person("fin3-costs@ghar.test", "SALES", costGrants, [...COST_KEYS]),
    approver: await person("fin3-approver@ghar.test", "SALES", approverGrants),
    hotelId: await hotelRecord(ctx),
    vehicleId: await vehicleRecord(ctx),
  };
}, 600_000);

afterAll(async () => {
  await ctx?.close();
});

// ---------------------------------------------------------------------------------------------------------
describe("database rules (CHECKs, triggers, keys)", () => {
  let bookingId: string;
  let customerId: string;
  let reminderTaskId: string;

  beforeAll(async () => {
    const b = await bookingFor("Rules booking", "SALES_FU", 5, 30);
    bk.rules = b;
    bookingId = b.id;
    const row = await ctx.prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
    customerId = row.customerId;
    await planAt(bookingId, 2);
    reminderTaskId = at(await remindersOf(bookingId)).taskId;
  });

  const base = () => ({
    organizationId: ctx.orgA,
    title: "Rule test",
    status: "OPEN" as const,
    isPrivate: false,
    version: 1,
    assigneeId: ownerEmp,
  });

  it("a reminder needs its booking and customer, no creator and no privacy", async () => {
    await expect(
      ctx.prisma.task.create({
        data: { ...base(), type: "PAYMENT_REMINDER", customerId, bookingId, createdById: ownerEmp },
      }),
    ).rejects.toThrow();
    await expect(
      ctx.prisma.task.create({
        data: {
          ...base(),
          type: "PAYMENT_REMINDER",
          customerId,
          bookingId: null,
          createdById: null,
        },
      }),
    ).rejects.toThrow();
    await expect(
      ctx.prisma.task.create({
        data: {
          ...base(),
          type: "PAYMENT_REMINDER",
          customerId: null,
          bookingId,
          createdById: null,
        },
      }),
    ).rejects.toThrow();
    await expect(
      ctx.prisma.task.create({
        data: {
          ...base(),
          isPrivate: true,
          type: "PAYMENT_REMINDER",
          customerId,
          bookingId,
          createdById: null,
        },
      }),
    ).rejects.toThrow();
  });

  it("other task types need a creator and no booking link", async () => {
    await expect(
      ctx.prisma.task.create({
        data: { ...base(), type: "GENERAL", createdById: ownerEmp, bookingId },
      }),
    ).rejects.toThrow();
    await expect(
      ctx.prisma.task.create({ data: { ...base(), type: "GENERAL", createdById: null } }),
    ).rejects.toThrow();
  });

  it("a task cancelled with no cancelling employee is allowed only for a reminder", async () => {
    await expect(
      ctx.prisma.task.create({
        data: {
          ...base(),
          type: "GENERAL",
          createdById: ownerEmp,
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancelledById: null,
          cancelReason: "A system cancel is for reminders only",
        },
      }),
    ).rejects.toThrow();
  });

  it("the booking link of a reminder never changes (trigger)", async () => {
    const other = await bookingFor("Rules other", "SALES_FU", 6, 30);
    await expect(
      ctx.prisma.task.update({ where: { id: reminderTaskId }, data: { bookingId: other.id } }),
    ).rejects.toThrow();
  });

  it("reminders are append-only: no update, delete or truncate", async () => {
    const row = at(await remindersOf(bookingId));
    const id = (
      await ctx.prisma.paymentReminder.findFirstOrThrow({ where: { taskId: row.taskId } })
    ).id;
    await expect(
      ctx.prisma.paymentReminder.update({ where: { id }, data: { seq: 9 } }),
    ).rejects.toThrow();
    await expect(
      ctx.prisma.paymentReminder.deleteMany({ where: { taskId: row.taskId } }),
    ).rejects.toThrow();
    await expect(rawQuery(`TRUNCATE "PaymentReminder"`)).rejects.toThrow();
  });

  it("a reminder names a payment reminder task of its own booking (trigger)", async () => {
    const general = await ctx.prisma.task.create({
      data: { ...base(), type: "GENERAL", createdById: ownerEmp },
    });
    await expect(
      ctx.prisma.paymentReminder.create({
        data: {
          organizationId: ctx.orgA,
          bookingId,
          seq: 77,
          dueDate: new Date("2027-01-01T00:00:00Z"),
          kind: "BEFORE_DUE",
          taskId: general.id,
        },
      }),
    ).rejects.toThrow();
  });

  it("one reminder per instalment and kind, ever (unique key)", async () => {
    const mk = () =>
      ctx.prisma.task.create({
        data: { ...base(), type: "PAYMENT_REMINDER", customerId, bookingId, createdById: null },
        select: { id: true },
      });
    const t1 = await mk();
    const t2 = await mk();
    const key = {
      organizationId: ctx.orgA,
      bookingId,
      seq: 88,
      dueDate: new Date("2027-02-01T00:00:00Z"),
      kind: "BEFORE_DUE" as const,
    };
    await ctx.prisma.paymentReminder.create({ data: { ...key, taskId: t1.id } });
    await expect(
      ctx.prisma.paymentReminder.create({ data: { ...key, taskId: t2.id } }),
    ).rejects.toThrow();
  });

  it("settings ranges: daysBefore 0..30, daysAfter 1..30 (or null)", async () => {
    await expect(
      ctx.prisma.paymentReminderSettings.create({
        data: { organizationId: ctx.orgB, daysBefore: 31, daysAfter: 1 },
      }),
    ).rejects.toThrow();
    await expect(
      ctx.prisma.paymentReminderSettings.create({
        data: { organizationId: ctx.orgB, daysBefore: 3, daysAfter: 0 },
      }),
    ).rejects.toThrow();
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("planning by day (BEFORE_DUE, AFTER_DUE, catch-up, idempotency)", () => {
  it("BEFORE_DUE from 3 days before the due date up to the due date; the overdue reminder supersedes it", async () => {
    const a = await bookingFor("Reminder A", "SALES_FU", 10, 30);
    bk.A = a;
    await planAt(a.id, 6);
    expect(await remindersOf(a.id)).toHaveLength(0);

    await planAt(a.id, 7);
    let rs = await remindersOf(a.id);
    expect(rs).toHaveLength(1);
    const before1 = at(rs);
    expect(before1).toMatchObject({ seq: 1, kind: "BEFORE_DUE", dueDate: T(10) });
    expect(before1.task).toMatchObject({
      type: "PAYMENT_REMINDER",
      status: "OPEN",
      isPrivate: false,
      createdById: null,
      bookingId: a.id,
      title: paymentReminderTitle("BEFORE_DUE", LABEL1, T(10), a.number),
      details: null,
    });
    // 18:00 Asia/Kolkata is 12:30 UTC (no daylight saving time).
    expect(before1.task.dueAt?.toISOString()).toBe(`${T(10)}T12:30:00.000Z`);
    expect(before1.task.assigneeId).toBe(await empIdOf("SALES_FU"));

    await planAt(a.id, 8);
    await planAt(a.id, 10);
    expect((await remindersOf(a.id)).map((r) => r.kind)).toEqual(["BEFORE_DUE"]);

    // The day after the due date: the overdue reminder is created and the before-due one closes.
    await planAt(a.id, 11);
    rs = await remindersOf(a.id);
    const after1 = must(rs.find((r) => r.kind === "AFTER_DUE"));
    expect(after1).toMatchObject({ seq: 1, dueDate: T(10) });
    expect(after1.task.title).toBe(paymentReminderTitle("AFTER_DUE", LABEL1, T(10), a.number));
    expect(after1.task.dueAt?.toISOString()).toBe(`${T(11)}T12:30:00.000Z`);
    const closedBefore = must(rs.find((r) => r.kind === "BEFORE_DUE"));
    expect(closedBefore.task.status).toBe("CANCELLED");
    expect(closedBefore.task.cancelReason).toBe(
      REMINDER_CLOSE_REASON_TEXT.OVERDUE_REMINDER_CREATED,
    );
    expect(closedBefore.task.cancelledById).toBeNull();

    // The second instalment starts its window 3 days before its own due date.
    await planAt(a.id, 27);
    rs = await remindersOf(a.id);
    expect(rs.find((r) => r.seq === 2)).toMatchObject({ kind: "BEFORE_DUE", dueDate: T(30) });
    expect(rs).toHaveLength(3);
    await planAt(a.id, 27);
    expect(await remindersOf(a.id)).toHaveLength(3);
  });

  it("AFTER_DUE catches up after downtime and supersedes the before-due reminder", async () => {
    const b = await bookingFor("Reminder B", "SALES_FU", 0, 30);
    bk.B = b;
    // Created at write time: the instalment is due today, so the before-due reminder exists already.
    expect((await remindersOf(b.id)).map((r) => r.kind)).toEqual(["BEFORE_DUE"]);
    await planAt(b.id, 4);
    const rs = await remindersOf(b.id);
    expect(rs.find((r) => r.kind === "AFTER_DUE")).toMatchObject({ seq: 1, dueDate: T(0) });
    expect(rs.find((r) => r.kind === "BEFORE_DUE")?.task.status).toBe("CANCELLED");
    await planAt(b.id, 4);
    expect(await remindersOf(b.id)).toHaveLength(2);
  });

  it("repeated and concurrent runs create one reminder per instalment", async () => {
    const c = await bookingFor("Reminder C", "SALES_FU", 5, 30);
    await planAt(c.id, 2);
    await planAt(c.id, 2);
    expect(await remindersOf(c.id)).toHaveLength(1);

    const d = await bookingFor("Reminder D", "SALES_FU", 5, 30);
    // No run may fail: the booking lock serialises them, the later runs find the reminder recorded.
    await Promise.all([planAt(d.id, 2), planAt(d.id, 2), planAt(d.id, 2)]);
    const rs = await remindersOf(d.id);
    expect(rs).toHaveLength(1);
    expect(await ctx.prisma.task.count({ where: { bookingId: d.id } })).toBe(1);
  });

  it("an instalment that is already covered gets no reminder", async () => {
    const e = await bookingFor("Reminder E", "SALES_FU", 5, 30);
    const pay = await received(acc, e.id, e.a1);
    expect(pay.status).toBe(201);
    await planAt(e.id, 2);
    expect(await remindersOf(e.id)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("assignment (booking owner, organisation owner fallback)", () => {
  it("the booking owner with followups.view gets the reminder; without it, the organisation owner does", async () => {
    const withView = await bookingFor("Owner view", "SALES_FU", 5, 30);
    await planAt(withView.id, 2);
    const r1 = at(await remindersOf(withView.id));
    expect(r1.task.assigneeId).toBe(await empIdOf("SALES_FU"));
    const emp = await ctx.prisma.employee.findUniqueOrThrow({
      where: { id: r1.task.assigneeId },
      select: { primaryDepartmentId: true },
    });
    expect(r1.task.departmentId).toBe(emp.primaryDepartmentId);

    const noView = await bookingFor("Owner no view", "SALES", 5, 30);
    await planAt(noView.id, 2);
    expect(at(await remindersOf(noView.id)).task.assigneeId).toBe(ownerEmp);
  });

  it("an inactive booking owner hands the reminder to the organisation owner; the audit has no actor", async () => {
    const off = await bookingFor("Owner inactive", "SALES_OFF", 5, 30);
    const offUser = ctx.people.SALES_OFF;
    if (!offUser) throw new Error("SALES_OFF not set up");
    await ctx.prisma.user.update({
      where: { id: offUser.userId },
      data: { status: "DEACTIVATED" },
    });
    await planAt(off.id, 2);
    const r = at(await remindersOf(off.id));
    expect(r.task.assigneeId).toBe(ownerEmp);

    const audit = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { entityType: "Task", entityId: r.taskId, action: "TASK_CREATED" },
    });
    expect(audit.actorUserId).toBeNull();
    expect(JSON.stringify(audit.after)).not.toMatch(AMOUNT_KEY);
    const event = await ctx.prisma.activityEvent.findFirstOrThrow({
      where: { entityType: "TASK", entityId: r.taskId, eventType: "task.created" },
    });
    expect(event.actorId).toBeNull();
    expect(event.customerId).toBe(r.task.customerId);
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("closing and the per-write hooks", () => {
  it("a payment that covers the instalment closes its reminder in the same request", async () => {
    const i = await bookingFor("Close paid", "SALES_FU", 5, 30);
    await planAt(i.id, 2);
    const open = at(await remindersOf(i.id));
    expect(open.task.status).toBe("OPEN");

    const res = await received(acc, i.id, i.a1);
    expect(res.status).toBe(201);
    const closed = at(await remindersOf(i.id));
    expect(closed.task).toMatchObject({ status: "CANCELLED", cancelledById: null });
    expect(closed.task.cancelReason).toBe(REMINDER_CLOSE_REASON_TEXT.INSTALMENT_PAID);

    // A refund reopens the money, but a reminder is created once, ever.
    const refund = await call(acc, "post", `${API}/payments/${res.body.id as string}/refunds`, {
      kind: "REFUND",
      idempotencyKey: randomUUID(),
      amountPaise: i.a1.toString(),
      method: "UPI",
      returnedOn: T0(),
      reason: REASON,
    });
    expect(refund.status).toBe(201);
    await planAt(i.id, 2);
    const after = await remindersOf(i.id);
    expect(after).toHaveLength(1);
    expect(at(after).task.status).toBe("CANCELLED");
  });

  it("a failing reminder sync rolls the payment back: no payment is stored and the error is not swallowed", async () => {
    const r = await bookingFor("Rollback", "SALES_FU", 5, 30);
    const sync = ctx.app.get(ReminderSyncService);
    const spy = vi.spyOn(sync, "syncBooking").mockRejectedValueOnce(new Error("sync failed"));
    try {
      const before = await ctx.prisma.customerPayment.count({ where: { bookingId: r.id } });
      const res = await received(acc, r.id, r.a1);
      expect(res.status).toBe(500);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(await ctx.prisma.customerPayment.count({ where: { bookingId: r.id } })).toBe(before);
    } finally {
      spy.mockRestore();
    }
  });

  it("closes when the booking is cancelled", async () => {
    const j = await bookingFor("Close cancelled", "SALES_FU", 5, 30);
    await planAt(j.id, 2);
    const res = await call(ctx.owner, "post", `${B}/${j.id}/status`, {
      expectedVersion: 1,
      to: "CANCELLED",
      reason: "Customer withdrew the trip",
    });
    expect(res.status).toBe(200);
    bk.cancelled = j;
    const r = at(await remindersOf(j.id));
    expect(r.task.status).toBe("CANCELLED");
    expect(r.task.cancelReason).toBe(REMINDER_CLOSE_REASON_TEXT.BOOKING_CANCELLED);
  });

  it("closes when the instalment leaves the schedule (a new revision moves its due date)", async () => {
    const k = await bookingFor("Close schedule", "SALES_FU", 5, 30);
    await planAt(k.id, 2);
    const put = await call(acc, "put", SCHED(k.id), {
      expectedRevision: 1,
      reason: "Moved the first instalment",
      instalments: [
        { label: LABEL1, dueDate: T(6), amountPaise: k.a1.toString() },
        { label: LABEL2, dueDate: T(30), amountPaise: k.a2.toString() },
      ],
    });
    expect(put.status).toBe(200);
    const old = must((await remindersOf(k.id)).find((r) => r.dueDate === T(5)));
    expect(old.task.status).toBe("CANCELLED");
    expect(old.task.cancelReason).toBe(REMINDER_CLOSE_REASON_TEXT.SCHEDULE_CHANGED);
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("task API for payment reminders", () => {
  let t: Bk;
  let reminderId: string;

  beforeAll(async () => {
    t = await bookingFor("Task API", "SALES_FU", 5, 30);
    await planAt(t.id, 2);
    reminderId = at(await remindersOf(t.id)).taskId;
  });

  it("the view: system-created (no creator), booking and customer linked, no edit action", async () => {
    const res = await call(who(ctx, "SALES_FU"), "get", `${TASKS}/${reminderId}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      type: "PAYMENT_REMINDER",
      createdBy: null,
      bookingId: t.id,
      booking: { id: t.id, number: t.number },
      isPrivate: false,
      status: "OPEN",
    });
    expect(res.body.customerId).toEqual(expect.any(String));
    expect(res.body.allowedActions).toEqual(
      expect.arrayContaining(["complete", "cancel", "reassign"]),
    );
    expect(res.body.allowedActions).not.toContain("edit");
  });

  it("POST cannot create a reminder (400); PATCH is refused with 422 task_system_managed and changes nothing", async () => {
    const created = await call(who(ctx, "SALES_FU"), "post", TASKS, {
      type: "PAYMENT_REMINDER",
      title: "Manual reminder",
      customerId: (await ctx.prisma.booking.findUniqueOrThrow({ where: { id: t.id } })).customerId,
    });
    expect(created.status).toBe(400);

    const before = await call(who(ctx, "SALES_FU"), "get", `${TASKS}/${reminderId}`);
    const res = await call(who(ctx, "SALES_FU"), "patch", `${TASKS}/${reminderId}`, {
      expectedVersion: before.body.version,
      title: "Changed by hand",
    });
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe("task_system_managed");
    const after = await call(who(ctx, "SALES_FU"), "get", `${TASKS}/${reminderId}`);
    expect(after.body.title).toBe(before.body.title);
    expect(after.body.version).toBe(before.body.version);
  });

  it("scope comes before the system rule: a PATCH out of scope is 404, as for any task", async () => {
    const res = await call(who(ctx, "OWN_EDIT"), "patch", `${TASKS}/${reminderId}`, {
      expectedVersion: 1,
      title: "Not mine",
    });
    expect(res.status).toBe(404);
  });

  it("the booking link is hidden from a viewer without booking visibility, shown to the finance reach", async () => {
    const viewer = await call(who(ctx, "VIEWER"), "get", `${TASKS}/${reminderId}`);
    expect(viewer.status).toBe(200);
    expect(viewer.body.bookingId).toBe(t.id);
    expect(viewer.body.booking).toBeUndefined();

    const reach = await call(finReach, "get", `${TASKS}?view=all&bookingId=${t.id}`);
    expect(reach.status).toBe(200);
    const shown = (reach.body.items as Record<string, unknown>[]).find((x) => x.id === reminderId);
    expect(shown?.booking).toEqual({ id: t.id, number: t.number });

    const own = await call(who(ctx, "SALES_FU"), "get", `${TASKS}/${reminderId}`);
    expect(own.body.booking).toEqual({ id: t.id, number: t.number });
  });

  it("the booking filter needs the booking visible (404 otherwise) and lists the reminders", async () => {
    const hidden = await call(who(ctx, "VIEWER"), "get", `${TASKS}?bookingId=${t.id}`);
    expect(hidden.status).toBe(404);
    const visible = await call(
      who(ctx, "SALES_FU"),
      "get",
      `${TASKS}?bookingId=${t.id}&status=OPEN`,
    );
    expect(visible.status).toBe(200);
    expect((visible.body.items as { id: string }[]).map((x) => x.id)).toEqual([reminderId]);
  });

  it("the staff lifecycle works: complete without an outcome, then the task is final", async () => {
    const res = await call(who(ctx, "SALES_FU"), "post", `${TASKS}/${reminderId}/complete`, {
      expectedVersion: 1,
    });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("DONE");
    const again = await call(who(ctx, "SALES_FU"), "post", `${TASKS}/${reminderId}/cancel`, {
      expectedVersion: 2,
      reason: "Too late to cancel",
    });
    expect(again.status).toBe(422);
    expect(ruleOf(again)).toBe("task_closed");
  });

  it("cancel by staff records the employee; reassign moves the reminder", async () => {
    const t2 = await bookingFor("Task API two", "SALES_FU", 5, 30);
    await planAt(t2.id, 2);
    const cancelId = at(await remindersOf(t2.id)).taskId;
    const c = await call(who(ctx, "SALES_FU"), "post", `${TASKS}/${cancelId}/cancel`, {
      expectedVersion: 1,
      reason: "Customer paid in cash",
    });
    expect(c.status).toBe(200);
    expect(c.body).toMatchObject({ status: "CANCELLED", cancelReason: "Customer paid in cash" });
    expect(c.body.cancelledBy).toMatchObject({ employeeId: await empIdOf("SALES_FU") });

    const t3 = await bookingFor("Task API three", "SALES_FU", 5, 30);
    await planAt(t3.id, 2);
    const moveId = at(await remindersOf(t3.id)).taskId;
    const r = await call(ctx.owner, "post", `${TASKS}/${moveId}/assignee`, {
      expectedVersion: 1,
      assigneeId: await empIdOf("VIEWER"),
    });
    expect(r.status).toBe(200);
    expect(r.body.assignee).toMatchObject({ employeeId: await empIdOf("VIEWER") });
  });

  it("no amount anywhere: task views, the audit rows and the customer timeline", async () => {
    const amounts = [t.a1.toString(), t.a2.toString(), t.total.toString()];
    const list = await call(ctx.owner, "get", `${TASKS}?view=all&status=OPEN&bookingId=${t.id}`);
    const view = await call(ctx.owner, "get", `${TASKS}/${reminderId}`);
    // The list's own `total` is the page count of visible tasks, not money: the items are checked.
    for (const body of [list.body.items, view.body]) {
      expect(keysDeep(body).filter((k) => AMOUNT_KEY.test(k))).toEqual([]);
      const json = JSON.stringify(body);
      for (const a of amounts) expect(json).not.toContain(a);
    }

    const audit = await ctx.prisma.auditLog.findMany({
      where: { entityType: "Task", entityId: reminderId },
    });
    expect(audit.length).toBeGreaterThan(0);
    for (const row of audit) {
      expect(keysDeep([row.before, row.after]).filter((k) => AMOUNT_KEY.test(k))).toEqual([]);
      for (const a of amounts) expect(JSON.stringify(row)).not.toContain(a);
    }

    const customerId = view.body.customerId as string;
    const timeline = await call(
      ctx.owner,
      "get",
      `${API}/customers/${customerId}/timeline?limit=100`,
    );
    expect(timeline.status).toBe(200);
    expect(keysDeep(timeline.body).filter((k) => AMOUNT_KEY.test(k))).toEqual([]);
    for (const a of amounts) expect(JSON.stringify(timeline.body)).not.toContain(a);
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("the daily job", () => {
  it("runFor syncs every candidate booking for the given day; cancelled bookings are not touched", async () => {
    const p = await bookingFor("Job P", "SALES_FU", 4, 30);
    expect(await remindersOf(p.id)).toHaveLength(0);
    const cancelled = BK("cancelled");
    const before = (await remindersOf(cancelled.id)).length;

    const result = await ctx.app.get(PaymentReminderJob).runFor(T(1));
    expect(result.failed).toBe(0);
    expect(result.synced).toBe(result.bookings);
    expect(result.bookings).toBeGreaterThan(0);
    const rs = await remindersOf(p.id);
    expect(rs.map((r) => r.kind)).toEqual(["BEFORE_DUE"]);
    expect((await remindersOf(cancelled.id)).length).toBe(before);
  });
});

// ---------------------------------------------------------------------------------------------------------
describe("settings (GET/PUT /settings/payment-reminders)", () => {
  it("GET with no row answers the defaults 3 and 1 at version 0", async () => {
    const res = await call(ctx.owner, "get", SETTINGS);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ daysBefore: 3, daysAfter: 1, version: 0 });
  });

  it("the sales role has neither settings key: 403 on both routes", async () => {
    expect((await call(who(ctx, "SALES"), "get", SETTINGS)).status).toBe(403);
    const put = await call(who(ctx, "SALES"), "put", SETTINGS, {
      expectedVersion: 0,
      daysBefore: 2,
      daysAfter: 1,
    });
    expect(put.status).toBe(403);
  });

  it("the first save creates the row (version 1) and is audited with the values before and after", async () => {
    const res = await call(ctx.owner, "put", SETTINGS, {
      expectedVersion: 0,
      daysBefore: 5,
      daysAfter: 2,
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ daysBefore: 5, daysAfter: 2, version: 1 });
    const audit = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { action: "PAYMENT_REMINDER_SETTINGS_UPDATED" },
      orderBy: { at: "desc" },
    });
    expect(audit.before).toEqual({ daysBefore: 3, daysAfter: 1, version: 0 });
    expect(audit.after).toEqual({ daysBefore: 5, daysAfter: 2, version: 1 });
  });

  it("a stale version is 409 VERSION_CONFLICT and nothing changes; the ranges are validated", async () => {
    const stale = await call(ctx.owner, "put", SETTINGS, {
      expectedVersion: 0,
      daysBefore: 7,
      daysAfter: 2,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("VERSION_CONFLICT");
    expect((await call(ctx.owner, "get", SETTINGS)).body).toMatchObject({
      daysBefore: 5,
      version: 1,
    });

    expect(
      (await call(ctx.owner, "put", SETTINGS, { expectedVersion: 1, daysBefore: 31, daysAfter: 2 }))
        .status,
    ).toBe(400);
    expect(
      (await call(ctx.owner, "put", SETTINGS, { expectedVersion: 1, daysBefore: 5, daysAfter: 0 }))
        .status,
    ).toBe(400);
  });

  it("null switches a kind off: no before-due reminders, after-due still created", async () => {
    const off = await call(ctx.owner, "put", SETTINGS, {
      expectedVersion: 1,
      daysBefore: null,
      daysAfter: 2,
    });
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ daysBefore: null, daysAfter: 2, version: 2 });

    const s = await bookingFor("Settings off", "SALES_FU", 2, 30);
    await planAt(s.id, 1);
    expect(await remindersOf(s.id)).toHaveLength(0);
    await planAt(s.id, 4);
    const rs = await remindersOf(s.id);
    expect(rs.map((r) => r.kind)).toEqual(["AFTER_DUE"]);
  });
});

describe("CRM-6 handover of payment reminders (D-083)", () => {
  it("moves a leaver's reminder to a target who sees the customer and enquiry but not the booking", async () => {
    // As a single reassignment (D-081 (3)): only the linked customer and enquiry must be visible. A
    // reminder carries no amount and shows its booking link only to viewers of the booking (D-082 (3)).
    const b = await bookingFor("Handover booking", "SALES_LEAVER", -3, 30);
    const leaver = await empIdOf("SALES_LEAVER");
    const target = await empIdOf("TARGET_NOBOOK");
    const open = await ctx.prisma.task.findMany({ where: { bookingId: b.id, status: "OPEN" } });
    expect(open.map((t) => [t.type, t.assigneeId])).toEqual([["PAYMENT_REMINDER", leaver]]);

    const res = await call(ctx.owner, "post", `${API}/employees/${leaver}/crm-handover`, {
      tasks: { toEmployeeId: target },
      reason: REASON,
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ tasks: { moved: 1 } });
    const moved = await ctx.prisma.task.findUniqueOrThrow({ where: { id: at(open).id } });
    expect(moved.assigneeId).toBe(target);
  });
});
