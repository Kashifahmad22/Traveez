import { describe, expect, it } from "vitest";
import { formatCalendarDate, formatDate, formatDateTime } from "./format-date";

describe("Indian date formats", () => {
  it("formats an instant as DD MMM YYYY in IST", () => {
    expect(formatDate("2026-12-05T20:00:00.000Z")).toBe("06 Dec 2026");
  });

  it("adds the time in IST", () => {
    expect(formatDateTime("2026-12-13T10:00:00.000Z")).toBe("13 Dec 2026, 15:30 IST");
  });

  it("formats a calendar date without shifting the day", () => {
    expect(formatCalendarDate("2026-04-01")).toBe("01 Apr 2026");
  });
});
