import { describe, expect, it } from "vitest";
import {
  REMINDER_CLOSE_REASON_TEXT,
  REMINDER_ROUTES,
  paymentReminderSettingsSchema,
  paymentReminderTitle,
  updatePaymentReminderSettingsRequestSchema,
} from "./reminders.js";
import { PAYMENT_VIEW_KEY } from "./payments.js";

describe("payment reminder settings", () => {
  it("accepts the defaults and switched-off offsets", () => {
    const s = { daysBefore: 3, daysAfter: 1, version: 0, updatedAt: "2026-12-10T00:00:00.000Z" };
    expect(paymentReminderSettingsSchema.safeParse(s).success).toBe(true);
    expect(
      paymentReminderSettingsSchema.safeParse({ ...s, daysBefore: null, daysAfter: null }).success,
    ).toBe(true);
  });

  it.each([
    ["a negative before", { daysBefore: -1 }],
    ["before over 30", { daysBefore: 31 }],
    ["after of 0 (same day is the before reminder)", { daysAfter: 0 }],
    ["after over 30", { daysAfter: 31 }],
    ["a fraction", { daysBefore: 1.5 }],
    ["no version", { expectedVersion: undefined }],
    ["an unknown key", { channel: "WHATSAPP" }],
  ])("rejects an update with %s", (_n, patch) => {
    expect(
      updatePaymentReminderSettingsRequestSchema.safeParse({
        expectedVersion: 0,
        daysBefore: 3,
        daysAfter: 1,
        ...patch,
      }).success,
    ).toBe(false);
  });
});

describe("reminder task text", () => {
  it("names the instalment, due date and booking and never an amount", () => {
    expect(paymentReminderTitle("BEFORE_DUE", "Balance", "2027-01-15", "B-2026-0001")).toBe(
      "Payment reminder: Balance due 2027-01-15 (B-2026-0001)",
    );
    expect(paymentReminderTitle("AFTER_DUE", "Balance", "2027-01-15", "B-2026-0001")).toBe(
      "Payment overdue: Balance was due 2027-01-15 (B-2026-0001)",
    );
  });

  it("has a cancel reason text of at least 5 characters for every close reason", () => {
    for (const t of Object.values(REMINDER_CLOSE_REASON_TEXT)) expect(t.length).toBeGreaterThan(4);
    expect(Object.keys(REMINDER_CLOSE_REASON_TEXT).sort()).toEqual(
      [
        "BOOKING_CANCELLED",
        "INSTALMENT_PAID",
        "OVERDUE_REMINDER_CREATED",
        "SCHEDULE_CHANGED",
      ].sort(),
    );
  });

  it("keeps reminder settings keys out of the payment leak guard's way", () => {
    expect(PAYMENT_VIEW_KEY.test("daysBefore")).toBe(false);
  });
});

describe("reminder routes", () => {
  it("are settings routes", () => {
    expect(REMINDER_ROUTES.map((r) => `${r.method} ${r.path} ${r.permission}`)).toEqual([
      "GET /settings/payment-reminders settings.view",
      "PUT /settings/payment-reminders settings.edit",
    ]);
  });
});
