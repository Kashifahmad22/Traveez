import { describe, expect, it } from "vitest";
import { setScheduleRequestSchema } from "@ghar/contracts";
import {
  buildSetScheduleBody,
  EMPTY_ROW,
  rowsFromSchedule,
  scheduleFormSchema,
  scheduleGuidance,
  type InstalmentRowValues,
} from "./edit/schedule-form";
import { bookingSchedule } from "@/test/schedule-fixtures";

const row = (label: string, dueDate: string, amount: string): InstalmentRowValues => ({
  label,
  dueDate,
  amount,
});

function issues(values: unknown, revising: boolean): string[] {
  const result = scheduleFormSchema(revising).safeParse(values);
  if (result.success) return [];
  return result.error.issues.map((i) => i.message);
}

describe("schedule form: client checks (the server decides the rest)", () => {
  it("accepts rows in due date order with a same-day pair", () => {
    const values = {
      rows: [row("A", "2026-12-05", "100.00"), row("B", "2026-12-05", "200")],
      reason: "",
    };
    expect(issues(values, false)).toEqual([]);
  });

  it("refuses rows that are out of due date order, on the later row", () => {
    const result = scheduleFormSchema(false).safeParse({
      rows: [row("A", "2026-12-20", "100"), row("B", "2026-12-05", "200")],
      reason: "",
    });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues).toEqual([
      expect.objectContaining({
        path: ["rows", 1, "dueDate"],
        message: "Instalments must be in due date order. Move this row or change its date.",
      }),
    ]);
  });

  it("refuses more than 24 instalments", () => {
    const rows = Array.from({ length: 25 }, (_, i) => row(`R${i}`, "2026-12-05", "1"));
    expect(issues({ rows, reason: "" }, false)).toContain(
      "A schedule can have at most 24 instalments.",
    );
    const twentyFour = rows.slice(0, 24);
    expect(issues({ rows: twentyFour, reason: "" }, false)).toEqual([]);
  });

  it("refuses an empty schedule", () => {
    expect(issues({ rows: [], reason: "" }, false)).toContain("Add at least one instalment.");
  });

  it("refuses zero, text and over-precise amounts, and an invalid calendar date", () => {
    const messages = issues(
      {
        rows: [
          row("A", "2026-02-30", "0"),
          row("B", "2026-12-05", "12.345"),
          row("C", "2026-12-05", "abc"),
        ],
        reason: "",
      },
      false,
    );
    expect(messages).toEqual(
      expect.arrayContaining([
        "Enter a valid due date.",
        "The amount must be more than zero.",
        expect.stringMatching(/plain amount|decimal|more than two|decimal places/i),
      ]),
    );
  });

  it("requires a reason of at least 5 characters when revising, and not for a first schedule", () => {
    const rows = [row("A", "2026-12-05", "100")];
    expect(issues({ rows, reason: "" }, true)).toEqual(["Enter a reason for the revision."]);
    expect(issues({ rows, reason: "  abc " }, true)).toEqual([
      "Keep the reason to at least 5 characters.",
    ]);
    expect(issues({ rows, reason: "" }, false)).toEqual([]);
  });
});

describe("schedule form: request body", () => {
  it("converts rupees to paise strings and sends expectedRevision and the reason only when revising", () => {
    const body = buildSetScheduleBody(
      {
        rows: [row(" Advance ", "2026-12-05", "1,500.50"), row("Final", "2026-12-25", "2000")],
        reason: " Split it ",
      },
      2,
      true,
    );
    expect(body).toEqual({
      expectedRevision: 2,
      reason: "Split it",
      instalments: [
        { label: "Advance", dueDate: "2026-12-05", amountPaise: "150050" },
        { label: "Final", dueDate: "2026-12-25", amountPaise: "200000" },
      ],
    });
    expect(setScheduleRequestSchema.safeParse(body).success).toBe(true);
  });

  it("omits the reason for a first schedule and sends expectedRevision 0", () => {
    const body = buildSetScheduleBody(
      { rows: [row("Only", "2026-12-05", "12")], reason: "" },
      0,
      false,
    );
    expect(body).toEqual({
      expectedRevision: 0,
      instalments: [{ label: "Only", dueDate: "2026-12-05", amountPaise: "1200" }],
    });
    expect("reason" in body).toBe(false);
  });

  it("throws rather than sending an unvalidated amount", () => {
    expect(() =>
      buildSetScheduleBody({ rows: [row("A", "2026-12-05", "x")], reason: "" }, 0, false),
    ).toThrow();
  });
});

describe("schedule form: starting rows and guidance", () => {
  it("starts from the current revision's instalments in rupees text, or one blank row", () => {
    expect(rowsFromSchedule(null)).toEqual([EMPTY_ROW]);
    const current = bookingSchedule().current;
    expect(rowsFromSchedule(current)[0]).toEqual({
      label: "Advance",
      dueDate: "2026-12-05",
      amount: "4000.00",
    });
  });

  it("shows the running difference against the booking total, in integer paise", () => {
    expect(scheduleGuidance("1200000", [row("A", "2026-12-05", "7000.00")])).toEqual({
      kind: "short",
      amountPaise: "500000",
      unreadable: 0,
    });
    expect(
      scheduleGuidance("1200000", [row("A", "2026-12-05", "7000"), row("B", "2026-12-05", "6000")]),
    ).toEqual({ kind: "over", amountPaise: "100000", unreadable: 0 });
    expect(
      scheduleGuidance("1200000", [
        row("A", "2026-12-05", "7000"),
        row("B", "2026-12-05", "5,000.00"),
      ]),
    ).toEqual({ kind: "matches", amountPaise: "0", unreadable: 0 });
  });

  it("counts unreadable amounts without adding them", () => {
    expect(
      scheduleGuidance("1200000", [row("A", "2026-12-05", "1.5.5"), row("B", "2026-12-05", "")]),
    ).toEqual({
      kind: "short",
      amountPaise: "1200000",
      unreadable: 2,
    });
  });
});
