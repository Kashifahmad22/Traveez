/**
 * Pure helpers of instalment schedules (FIN-002-BE, D-080): the due-list window and ordering, the cursor
 * round trip, the calendar arithmetic, and the schedule view on worked examples (no database).
 */
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  addDays,
  bookingScheduleOf,
  compareDue,
  decodeDueCursor,
  encodeDueCursor,
  inDueWindow,
  openInstalmentsOf,
  type RevisionRow,
} from "../src/payments/schedule-views";

const row = (
  revision: number,
  instalments: [string, string, bigint][],
  reason: string | null = revision === 1 ? null : "Revised",
): RevisionRow => ({
  revision,
  reason,
  createdAt: new Date("2026-12-10T04:00:00.000Z"),
  createdBy: { id: randomUUID(), name: "Accounts" },
  instalments: instalments.map(([label, due, amt], i) => ({
    seq: i + 1,
    label,
    dueDate: new Date(`${due}T00:00:00.000Z`),
    amountPaise: amt,
  })),
});

describe("calendar arithmetic", () => {
  it("steps across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-12-10", 0)).toBe("2026-12-10");
  });
});

describe("due window", () => {
  const today = "2026-12-10";
  it("overdue is strictly before today (due today is not overdue)", () => {
    expect(inDueWindow("2026-12-09", "overdue", today, 7)).toBe(true);
    expect(inDueWindow("2026-12-10", "overdue", today, 7)).toBe(false);
  });
  it("upcoming is today to today + withinDays, both ends included", () => {
    expect(inDueWindow("2026-12-10", "upcoming", today, 7)).toBe(true);
    expect(inDueWindow("2026-12-17", "upcoming", today, 7)).toBe(true);
    expect(inDueWindow("2026-12-18", "upcoming", today, 7)).toBe(false);
    expect(inDueWindow("2026-12-09", "upcoming", today, 7)).toBe(false);
  });
});

describe("due ordering and cursor", () => {
  it("orders by due date, then booking number, then seq", () => {
    const keys = [
      { dueDate: "2026-12-12", bookingNumber: "B-2026-0002", seq: 1 },
      { dueDate: "2026-12-10", bookingNumber: "B-2026-0009", seq: 1 },
      { dueDate: "2026-12-10", bookingNumber: "B-2026-0003", seq: 2 },
      { dueDate: "2026-12-10", bookingNumber: "B-2026-0003", seq: 1 },
    ];
    const sorted = [...keys]
      .sort(compareDue)
      .map((k) => `${k.dueDate} ${k.bookingNumber} ${k.seq}`);
    expect(sorted).toEqual([
      "2026-12-10 B-2026-0003 1",
      "2026-12-10 B-2026-0003 2",
      "2026-12-10 B-2026-0009 1",
      "2026-12-12 B-2026-0002 1",
    ]);
  });

  it("a cursor round-trips to its key", () => {
    const key = { dueDate: "2026-12-10", bookingNumber: "B-2026-0003", seq: 2 };
    expect(decodeDueCursor(encodeDueCursor(key))).toEqual(key);
  });

  it("anything that is not a cursor this API issued decodes to null", () => {
    expect(decodeDueCursor("not-a-cursor")).toBeNull();
    expect(decodeDueCursor("")).toBeNull();
    expect(decodeDueCursor(Buffer.from('{"a":1}').toString("base64url"))).toBeNull();
    expect(
      decodeDueCursor(Buffer.from(JSON.stringify(["2026-12-10", "B-1", 0])).toString("base64url")),
    ).toBeNull();
    // a valid shape with padding or a different encoding is refused by the round trip
    const good = encodeDueCursor({ dueDate: "2026-12-10", bookingNumber: "B-1", seq: 1 });
    expect(decodeDueCursor(`${good}=`)).toBeNull();
  });
});

describe("worked examples", () => {
  // Booking total 100,000.00 INR (10,000,000 paise): three instalments, 2,000,000 / 3,000,000 / 5,000,000.
  const lines = row(1, [
    ["Advance", "2026-12-01", 2_000_000n],
    ["Second", "2026-12-08", 3_000_000n],
    ["Balance", "2026-12-20", 5_000_000n],
  ]);
  const booking = {
    id: randomUUID(),
    number: "B-2026-0001",
    status: "CONFIRMED" as const,
    totalPaise: 10_000_000n,
  };
  const today = "2026-12-10";

  it("net received of 3,500,000 covers Advance, half of Second, and nothing of Balance", () => {
    const view = bookingScheduleOf({
      booking,
      revisions: [lines],
      ledger: [{ status: "RECEIVED", amountPaise: 3_500_000n, returns: [] }],
      today,
      canEdit: true,
    });
    expect(view.netReceivedPaise).toBe("3500000");
    expect(
      view.current?.instalments.map((i) => [i.state, i.coveredPaise, i.remainingPaise]),
    ).toEqual([
      ["PAID", "2000000", "0"],
      ["PARTIALLY_PAID", "1500000", "1500000"],
      ["UNPAID", "0", "5000000"],
    ]);
    // Second (due 8 Dec) is overdue on 10 Dec with its 1,500,000 remainder; Balance is not yet due
    expect(view.current?.overduePaise).toBe("1500000");
    expect(view.current?.nextDue).toEqual({
      seq: 2,
      label: "Second",
      dueDate: "2026-12-08",
      remainingPaise: "1500000",
    });
  });

  it("pending money never covers; overdue counts the unpaid remainder before today", () => {
    const view = bookingScheduleOf({
      booking,
      revisions: [lines],
      ledger: [{ status: "PENDING", amountPaise: 2_000_000n, returns: [] }],
      today,
      canEdit: true,
    });
    expect(view.netReceivedPaise).toBe("0");
    // Advance (due 1 Dec) and Second (due 8 Dec) are both before 10 Dec
    expect(view.current?.overduePaise).toBe("5000000");
    expect(view.current?.instalments.map((i) => i.isOverdue)).toEqual([true, true, false]);
  });

  it("a refund brings the instalment back, and a CANCELLED booking is never overdue", () => {
    const paid = bookingScheduleOf({
      booking,
      revisions: [lines],
      ledger: [
        {
          status: "RECEIVED",
          amountPaise: 2_000_000n,
          returns: [{ kind: "REFUND", amountPaise: 500_000n }],
        },
      ],
      today,
      canEdit: true,
    });
    expect(paid.current?.instalments[0]).toMatchObject({
      state: "PARTIALLY_PAID",
      remainingPaise: "500000",
    });

    const cancelled = bookingScheduleOf({
      booking: { ...booking, status: "CANCELLED" },
      revisions: [lines],
      ledger: [],
      today,
      canEdit: false,
    });
    expect(cancelled.current?.overduePaise).toBe("0");
    expect(cancelled.current?.nextDue).toBeNull();
    expect(cancelled.current?.instalments.every((i) => !i.isOverdue)).toBe(true);
  });

  it("the due items of a booking agree with its schedule view (same allocation)", () => {
    const items = openInstalmentsOf({
      booking: { ...booking, customerName: "Customer" },
      head: lines,
      ledger: [{ status: "RECEIVED", amountPaise: 3_500_000n, returns: [] }],
      today,
    });
    expect(items.map((i) => [i.seq, i.state, i.remainingPaise, i.daysOverdue])).toEqual([
      [2, "PARTIALLY_PAID", "1500000", 2],
      [3, "UNPAID", "5000000", 0],
    ]);
  });

  it("the revision history lists instalments in seq order with the first schedule's reason null", () => {
    const view = bookingScheduleOf({
      booking,
      revisions: [row(2, [["Full", "2026-12-20", 10_000_000n]]), lines],
      ledger: [],
      today,
      canEdit: true,
    });
    expect(view.history.map((h) => h.revision)).toEqual([2, 1]);
    expect(view.history[1]?.reason).toBeNull();
    expect(view.current?.revision).toBe(2);
  });
});
