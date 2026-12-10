import { describe, expect, it } from "vitest";
import { PAYMENT_VIEW_KEY } from "./payments.js";
import {
  MAX_INSTALMENTS,
  SCHEDULE_ROUTES,
  bookingScheduleSchema,
  dueInstalmentsPageSchema,
  dueInstalmentsQuerySchema,
  setScheduleRequestSchema,
} from "./schedules.js";

const ID = "0b8e6f2a-1c3d-4e5f-8a9b-0c1d2e3f4a5b";
const emp = { employeeId: ID, name: "Asha" };

const advance = { label: "Advance", dueDate: "2026-12-10", amountPaise: "2000000" };
const balance = { label: "Balance", dueDate: "2027-01-15", amountPaise: "4000000" };

describe("set schedule request", () => {
  it("accepts a first schedule without a reason", () => {
    expect(
      setScheduleRequestSchema.safeParse({ expectedRevision: 0, instalments: [advance, balance] })
        .success,
    ).toBe(true);
  });

  it("requires a reason for a revision", () => {
    const r = { expectedRevision: 1, instalments: [advance, balance] };
    expect(setScheduleRequestSchema.safeParse(r).success).toBe(false);
    expect(
      setScheduleRequestSchema.safeParse({ ...r, reason: "Customer asked to move the balance" })
        .success,
    ).toBe(true);
  });

  it("allows two instalments on the same day", () => {
    expect(
      setScheduleRequestSchema.safeParse({
        expectedRevision: 0,
        instalments: [advance, { ...balance, dueDate: advance.dueDate }],
      }).success,
    ).toBe(true);
  });

  it.each([
    ["no instalments", { instalments: [] }],
    ["due dates out of order", { instalments: [balance, advance] }],
    ["a zero amount", { instalments: [{ ...advance, amountPaise: "0" }] }],
    ["a rupee amount", { instalments: [{ ...advance, amountPaise: "20000.50" }] }],
    ["a blank label", { instalments: [{ ...advance, label: "  " }] }],
    ["a bad date", { instalments: [{ ...advance, dueDate: "10/12/2026" }] }],
    ["a negative revision", { expectedRevision: -1 }],
    ["a client total", { totalPaise: "6000000" }],
    ["a client status on an instalment", { instalments: [{ ...advance, state: "PAID" }] }],
    ["a short reason", { expectedRevision: 1, reason: "x" }],
  ])("rejects %s", (_n, patch) => {
    expect(
      setScheduleRequestSchema.safeParse({
        expectedRevision: 0,
        instalments: [advance, balance],
        ...patch,
      }).success,
    ).toBe(false);
  });

  it(`caps a schedule at ${MAX_INSTALMENTS} instalments`, () => {
    const many = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ ...advance, label: `Part ${i + 1}` }));
    expect(
      setScheduleRequestSchema.safeParse({
        expectedRevision: 0,
        instalments: many(MAX_INSTALMENTS),
      }).success,
    ).toBe(true);
    expect(
      setScheduleRequestSchema.safeParse({
        expectedRevision: 0,
        instalments: many(MAX_INSTALMENTS + 1),
      }).success,
    ).toBe(false);
  });
});

const view = {
  bookingId: ID,
  bookingNumber: "B-2026-0001",
  bookingStatus: "CONFIRMED",
  today: "2026-12-20",
  totalPaise: "6000000",
  netReceivedPaise: "2500000",
  current: {
    revision: 1,
    reason: null,
    createdBy: emp,
    createdAt: "2026-12-09T10:00:00.000Z",
    instalments: [
      {
        seq: 1,
        label: "Advance",
        dueDate: "2026-12-10",
        amountPaise: "2000000",
        coveredPaise: "2000000",
        remainingPaise: "0",
        state: "PAID",
        isOverdue: false,
      },
      {
        seq: 2,
        label: "Balance",
        dueDate: "2027-01-15",
        amountPaise: "4000000",
        coveredPaise: "500000",
        remainingPaise: "3500000",
        state: "PARTIALLY_PAID",
        isOverdue: false,
      },
    ],
    overduePaise: "0",
    nextDue: { seq: 2, label: "Balance", dueDate: "2027-01-15", remainingPaise: "3500000" },
  },
  history: [
    {
      revision: 1,
      reason: null,
      createdBy: emp,
      createdAt: "2026-12-09T10:00:00.000Z",
      instalments: [
        { seq: 1, ...advance },
        { seq: 2, ...balance },
      ],
    },
  ],
  canEdit: true,
};

describe("booking schedule view", () => {
  it("accepts the worked example", () => {
    expect(bookingScheduleSchema.parse(view).current?.instalments[1]?.state).toBe("PARTIALLY_PAID");
  });

  it("accepts a booking without a schedule", () => {
    expect(bookingScheduleSchema.safeParse({ ...view, current: null, history: [] }).success).toBe(
      true,
    );
  });

  it("rejects negative remaining amounts and unknown keys", () => {
    const bad = structuredClone(view);
    bad.current.instalments = [{ ...view.current.instalments[0], remainingPaise: "-1" }] as never;
    expect(bookingScheduleSchema.safeParse(bad).success).toBe(false);
    expect(bookingScheduleSchema.safeParse({ ...view, supplierCostPaise: "1" }).success).toBe(
      false,
    );
  });
});

describe("due instalments", () => {
  it("defaults to overdue, 7 days and the standard page size", () => {
    expect(dueInstalmentsQuerySchema.parse({})).toMatchObject({
      filter: "overdue",
      withinDays: 7,
      limit: 25,
    });
  });

  it.each([{ withinDays: "0" }, { withinDays: "91" }, { filter: "paid" }, { status: "x" }])(
    "rejects %o",
    (q) => expect(dueInstalmentsQuerySchema.safeParse(q).success).toBe(false),
  );

  it("accepts a page of open instalments only", () => {
    const item = {
      bookingId: ID,
      bookingNumber: "B-2026-0001",
      customerName: "Ravi Kumar",
      seq: 2,
      label: "Balance",
      dueDate: "2026-12-15",
      amountPaise: "4000000",
      remainingPaise: "3500000",
      state: "PARTIALLY_PAID",
      daysOverdue: 5,
    };
    const page = { today: "2026-12-20", items: [item], nextCursor: null };
    expect(dueInstalmentsPageSchema.safeParse(page).success).toBe(true);
    expect(
      dueInstalmentsPageSchema.safeParse({ ...page, items: [{ ...item, state: "PAID" }] }).success,
    ).toBe(false);
  });
});

describe("schedule routes and leak guard", () => {
  it("guards every route with a finance key", () => {
    expect(SCHEDULE_ROUTES.map((r) => `${r.method} ${r.path} ${r.permission}`)).toEqual([
      "GET /bookings/:id/schedule finance.view",
      "PUT /bookings/:id/schedule finance.edit",
      "GET /finance/instalments/due finance.view",
    ]);
  });

  it.each(["instalments", "overduePaise", "nextDue", "scheduleRevision"])(
    "flags %s as a finance key outside finance views",
    (k) => expect(PAYMENT_VIEW_KEY.test(k)).toBe(true),
  );

  it.each(["travelStart", "dueAt", "paymentTermsText"])("does not flag %s", (k) =>
    expect(PAYMENT_VIEW_KEY.test(k)).toBe(false),
  );
});
