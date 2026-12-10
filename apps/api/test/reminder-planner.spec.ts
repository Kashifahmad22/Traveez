import { describe, expect, it } from "vitest";
import {
  planReminders,
  type PlannerInstalment,
  type ExistingReminder,
} from "../src/payments/reminder-planner";

const on = { before: 3, after: 1 };
const bal = (over: Partial<PlannerInstalment> = {}): PlannerInstalment => ({
  seq: 2,
  label: "Balance",
  dueDate: "2027-01-15",
  remainingPaise: 4_000_000n,
  ...over,
});
const existing = (over: Partial<ExistingReminder> = {}): ExistingReminder => ({
  taskId: "t1",
  seq: 2,
  dueDate: "2027-01-15",
  kind: "BEFORE_DUE",
  open: true,
  ...over,
});

describe("planReminders (D-082)", () => {
  it("creates nothing before the window", () => {
    expect(planReminders("2027-01-11", "CONFIRMED", on, [bal()], [])).toEqual({
      create: [],
      close: [],
    });
  });

  it("creates the before-due reminder from 3 days before up to the due date", () => {
    for (const today of ["2027-01-12", "2027-01-14", "2027-01-15"]) {
      expect(planReminders(today, "CONFIRMED", on, [bal()], []).create).toEqual([
        { seq: 2, label: "Balance", dueDate: "2027-01-15", kind: "BEFORE_DUE" },
      ]);
    }
  });

  it("never creates the same reminder twice, open or closed", () => {
    expect(planReminders("2027-01-13", "CONFIRMED", on, [bal()], [existing()]).create).toEqual([]);
    expect(
      planReminders("2027-01-13", "CONFIRMED", on, [bal()], [existing({ open: false })]).create,
    ).toEqual([]);
  });

  it("creates the overdue reminder from 1 day after (catching up) and supersedes the open before-due one", () => {
    expect(planReminders("2027-01-15", "CONFIRMED", on, [bal()], [existing()]).create).toEqual([]);
    for (const today of ["2027-01-16", "2027-02-20"]) {
      expect(planReminders(today, "CONFIRMED", on, [bal()], [existing()])).toEqual({
        create: [{ seq: 2, label: "Balance", dueDate: "2027-01-15", kind: "AFTER_DUE" }],
        close: [{ taskId: "t1", reason: "OVERDUE_REMINDER_CREATED" }],
      });
    }
  });

  it("does not create a before-due reminder once the due date has passed", () => {
    const r = planReminders("2027-01-17", "CONFIRMED", on, [bal()], []);
    expect(r.create.map((c) => c.kind)).toEqual(["AFTER_DUE"]);
  });

  it("closes open reminders of a paid instalment and creates none for it", () => {
    const paid = bal({ remainingPaise: 0n });
    expect(
      planReminders(
        "2027-01-20",
        "CONFIRMED",
        on,
        [paid],
        [existing(), existing({ taskId: "t2", kind: "AFTER_DUE" })],
      ),
    ).toEqual({
      create: [],
      close: [
        { taskId: "t1", reason: "INSTALMENT_PAID" },
        { taskId: "t2", reason: "INSTALMENT_PAID" },
      ],
    });
  });

  it("closes reminders whose instalment left the schedule (seq or due date changed)", () => {
    const moved = bal({ dueDate: "2027-01-25" });
    const r = planReminders("2027-01-13", "CONFIRMED", on, [moved], [existing()]);
    expect(r.close).toEqual([{ taskId: "t1", reason: "SCHEDULE_CHANGED" }]);
    expect(r.create).toEqual([]); // the moved instalment's window has not opened yet
  });

  it("closes everything and creates nothing on a cancelled booking or with no schedule", () => {
    expect(planReminders("2027-01-16", "CANCELLED", on, [bal()], [existing()])).toEqual({
      create: [],
      close: [{ taskId: "t1", reason: "BOOKING_CANCELLED" }],
    });
    expect(planReminders("2027-01-16", "CONFIRMED", on, [], [existing()]).close).toEqual([
      { taskId: "t1", reason: "SCHEDULE_CHANGED" },
    ]);
  });

  it("ignores closed reminders when closing", () => {
    expect(
      planReminders(
        "2027-01-20",
        "CONFIRMED",
        on,
        [bal({ remainingPaise: 0n })],
        [existing({ open: false })],
      ).close,
    ).toEqual([]);
  });

  it("respects switched-off offsets and a same-day before-due setting", () => {
    expect(
      planReminders("2027-01-16", "CONFIRMED", { before: null, after: null }, [bal()], []),
    ).toEqual({
      create: [],
      close: [],
    });
    expect(
      planReminders("2027-01-14", "CONFIRMED", { before: 0, after: null }, [bal()], []).create,
    ).toEqual([]);
    expect(
      planReminders("2027-01-15", "CONFIRMED", { before: 0, after: null }, [bal()], []).create,
    ).toHaveLength(1);
  });

  it("handles several instalments independently, in due order", () => {
    const adv = bal({ seq: 1, label: "Advance", dueDate: "2027-01-05", remainingPaise: 100n });
    const r = planReminders("2027-01-13", "CONFIRMED", on, [bal(), adv], []);
    expect(r.create.map((c) => `${c.seq}:${c.kind}`)).toEqual(["1:AFTER_DUE", "2:BEFORE_DUE"]);
  });
});
