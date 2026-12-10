import { describe, expect, it } from "vitest";
import {
  allocateSchedule,
  daysOverdue,
  type ScheduleLine,
} from "../src/payments/schedule-allocation";

// Worked example (FINANCIAL §6): ₹60,000 total = ₹20,000 advance + ₹40,000 balance
const adv: ScheduleLine = {
  seq: 1,
  label: "Advance",
  dueDate: "2026-12-10",
  amountPaise: 2_000_000n,
};
const bal: ScheduleLine = {
  seq: 2,
  label: "Balance",
  dueDate: "2027-01-15",
  amountPaise: 4_000_000n,
};
const today = "2026-12-20";

const states = (r: ReturnType<typeof allocateSchedule>) =>
  r.instalments.map((i) => [i.state, i.coveredPaise, i.remainingPaise, i.isOverdue]);

describe("allocateSchedule (D-080: oldest due first)", () => {
  it("leaves everything unpaid with no money and flags the past instalment overdue", () => {
    const r = allocateSchedule([adv, bal], 0n, today, "CONFIRMED");
    expect(states(r)).toEqual([
      ["UNPAID", "0", "2000000", true],
      ["UNPAID", "0", "4000000", false],
    ]);
    expect(r.overduePaise).toBe("2000000");
    expect(r.nextDue).toEqual({
      seq: 1,
      label: "Advance",
      dueDate: "2026-12-10",
      remainingPaise: "2000000",
    });
  });

  it("covers the advance exactly", () => {
    const r = allocateSchedule([adv, bal], 2_000_000n, today, "CONFIRMED");
    expect(states(r)).toEqual([
      ["PAID", "2000000", "0", false],
      ["UNPAID", "0", "4000000", false],
    ]);
    expect(r.overduePaise).toBe("0");
    expect(r.nextDue?.seq).toBe(2);
  });

  it("spills money beyond the advance into the next instalment", () => {
    const r = allocateSchedule([adv, bal], 2_500_000n, today, "CONFIRMED");
    expect(states(r)).toEqual([
      ["PAID", "2000000", "0", false],
      ["PARTIALLY_PAID", "500000", "3500000", false],
    ]);
    expect(r.nextDue?.remainingPaise).toBe("3500000");
  });

  it("marks a partly paid past instalment overdue for its remainder", () => {
    const r = allocateSchedule([adv, bal], 500_000n, today, "CONFIRMED");
    expect(states(r)[0]).toEqual(["PARTIALLY_PAID", "500000", "1500000", true]);
    expect(r.overduePaise).toBe("1500000");
  });

  it("is fully paid with no next due", () => {
    const r = allocateSchedule([adv, bal], 6_000_000n, "2027-02-01", "CONFIRMED");
    expect(r.instalments.every((i) => i.state === "PAID" && !i.isOverdue)).toBe(true);
    expect(r.overduePaise).toBe("0");
    expect(r.nextDue).toBeNull();
  });

  it("is not overdue on its due date, only the day after", () => {
    expect(
      allocateSchedule([adv, bal], 0n, "2026-12-10", "CONFIRMED").instalments[0]?.isOverdue,
    ).toBe(false);
    expect(
      allocateSchedule([adv, bal], 0n, "2026-12-11", "CONFIRMED").instalments[0]?.isOverdue,
    ).toBe(true);
  });

  it("allocates by due date even if seq order differs, ties by seq", () => {
    const early: ScheduleLine = {
      seq: 3,
      label: "Early",
      dueDate: "2026-12-01",
      amountPaise: 1_000_000n,
    };
    const same: ScheduleLine = {
      seq: 2,
      label: "Same day",
      dueDate: "2026-12-01",
      amountPaise: 1_000_000n,
    };
    const r = allocateSchedule([early, same], 1_000_000n, today, "CONFIRMED");
    expect(r.instalments.map((i) => [i.seq, i.state])).toEqual([
      [2, "PAID"],
      [3, "UNPAID"],
    ]);
  });

  it("has nothing overdue and no next due on a cancelled booking, but keeps coverage", () => {
    const r = allocateSchedule([adv, bal], 500_000n, today, "CANCELLED");
    expect(states(r)).toEqual([
      ["PARTIALLY_PAID", "500000", "1500000", false],
      ["UNPAID", "0", "4000000", false],
    ]);
    expect(r.overduePaise).toBe("0");
    expect(r.nextDue).toBeNull();
  });

  it("re-derives after a refund lowers net received (a paid instalment reopens)", () => {
    expect(allocateSchedule([adv, bal], 2_000_000n, today, "CONFIRMED").instalments[0]?.state).toBe(
      "PAID",
    );
    const after = allocateSchedule([adv, bal], 1_200_000n, today, "CONFIRMED");
    expect(states(after)[0]).toEqual(["PARTIALLY_PAID", "1200000", "800000", true]);
  });

  it("throws on corrupt input rather than inventing numbers", () => {
    expect(() => allocateSchedule([adv, bal], -1n, today, "CONFIRMED")).toThrow(/invariant/);
    expect(() => allocateSchedule([adv, bal], 6_000_001n, today, "CONFIRMED")).toThrow(/invariant/);
    expect(() => allocateSchedule([{ ...adv, amountPaise: 0n }], 0n, today, "CONFIRMED")).toThrow(
      /invariant/,
    );
  });
});

describe("daysOverdue", () => {
  it.each([
    ["2026-12-20", "2026-12-20", 0],
    ["2026-12-25", "2026-12-20", 0],
    ["2026-12-19", "2026-12-20", 1],
    ["2026-11-30", "2026-12-20", 20],
    ["2026-02-28", "2026-03-01", 1],
    ["2024-02-28", "2024-03-01", 2],
    ["2026-12-31", "2027-01-01", 1],
  ])("due %s, today %s → %i", (due, now, n) => expect(daysOverdue(due, now)).toBe(n));
});
