import { describe, expect, it } from "vitest";
import {
  buildReminderRequest,
  DAYS_AFTER_OPTIONS,
  DAYS_BEFORE_OPTIONS,
  fromDays,
  REMINDER_OFF,
  toDays,
} from "./reminder-options";

describe("reminder select options", () => {
  it("offers Off then 0..30 before the due date", () => {
    expect(DAYS_BEFORE_OPTIONS).toHaveLength(32);
    expect(DAYS_BEFORE_OPTIONS[0]?.value).toBe(REMINDER_OFF);
    expect(DAYS_BEFORE_OPTIONS[1]).toEqual({ value: "0", label: "On the due date" });
    expect(DAYS_BEFORE_OPTIONS.at(-1)?.value).toBe("30");
  });

  it("offers Off then 1..30 after the due date (no zero)", () => {
    expect(DAYS_AFTER_OPTIONS).toHaveLength(31);
    expect(DAYS_AFTER_OPTIONS.map((o) => o.value)).not.toContain("0");
    expect(DAYS_AFTER_OPTIONS[1]).toEqual({ value: "1", label: "1 day after the due date" });
    expect(DAYS_AFTER_OPTIONS.at(-1)?.value).toBe("30");
  });
});

describe("value mapping", () => {
  it("maps Off to null and a number string to its number", () => {
    expect(toDays(REMINDER_OFF)).toBeNull();
    expect(toDays("0")).toBe(0);
    expect(toDays("30")).toBe(30);
  });

  it("maps null back to Off", () => {
    expect(fromDays(null)).toBe(REMINDER_OFF);
    expect(fromDays(3)).toBe("3");
  });
});

describe("buildReminderRequest", () => {
  it("sends the expected version with both windows", () => {
    expect(buildReminderRequest({ daysBefore: "3", daysAfter: "1" }, 4)).toEqual({
      body: { expectedVersion: 4, daysBefore: 3, daysAfter: 1 },
    });
  });

  it("sends null for a switched-off reminder", () => {
    expect(buildReminderRequest({ daysBefore: REMINDER_OFF, daysAfter: REMINDER_OFF }, 1)).toEqual({
      body: { expectedVersion: 1, daysBefore: null, daysAfter: null },
    });
  });

  it("accepts the bounds: 0 and 30 before, 1 and 30 after", () => {
    expect("body" in buildReminderRequest({ daysBefore: "0", daysAfter: "1" }, 1)).toBe(true);
    expect("body" in buildReminderRequest({ daysBefore: "30", daysAfter: "30" }, 1)).toBe(true);
  });

  it("refuses values outside the bounds before anything is sent", () => {
    const tooManyBefore = buildReminderRequest({ daysBefore: "31", daysAfter: "1" }, 1);
    expect(tooManyBefore).toEqual({
      issue: "Choose Off or a whole number of days from 0 to 30.",
    });
    const zeroAfter = buildReminderRequest({ daysBefore: "3", daysAfter: "0" }, 1);
    expect(zeroAfter).toEqual({
      issue: "Choose Off or a whole number of days from 1 to 30.",
    });
  });
});
