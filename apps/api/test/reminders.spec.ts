/**
 * Payment reminder helpers (FIN-003-BE, D-082): the due instant (18:00 Asia/Kolkata = 12:30 UTC, no DST) and the
 * classifier that tells a duplicate PaymentReminder key from any other error (the sync treats only the former as
 * "already created").
 */
import { describe, expect, it } from "vitest";
import { reminderDueAt } from "../src/reminders/reminder-time";
import { isReminderDuplicate } from "../src/reminders/reminder-sync.service";

describe("reminderDueAt", () => {
  it("is 18:00 Asia/Kolkata on the calendar date (12:30 UTC)", () => {
    expect(reminderDueAt("2026-12-10").toISOString()).toBe("2026-12-10T12:30:00.000Z");
    expect(reminderDueAt("2027-01-01").toISOString()).toBe("2027-01-01T12:30:00.000Z");
  });
});

describe("isReminderDuplicate", () => {
  it("accepts a unique violation of the PaymentReminder key (Prisma P2002 or PostgreSQL 23505)", () => {
    expect(
      isReminderDuplicate({
        code: "P2002",
        message:
          "Unique constraint failed on the constraint: `PaymentReminder_organizationId_bookingId_seq_dueDate_kind_key`",
      }),
    ).toBe(true);
    expect(
      isReminderDuplicate({
        message:
          'duplicate key value violates unique constraint "PaymentReminder_taskId_organizationId_key"',
      }),
    ).toBe(true);
  });

  it("rejects other errors, other unique violations and non-errors", () => {
    expect(
      isReminderDuplicate({
        code: "P2002",
        message: "Unique constraint failed on the fields: (`email`)",
      }),
    ).toBe(false);
    expect(isReminderDuplicate({ code: "P2003", message: "PaymentReminder foreign key" })).toBe(
      false,
    );
    expect(isReminderDuplicate(new Error("connection reset"))).toBe(false);
    expect(isReminderDuplicate(undefined)).toBe(false);
  });
});
