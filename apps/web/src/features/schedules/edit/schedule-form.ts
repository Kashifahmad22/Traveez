import {
  MAX_INSTALMENTS,
  parseMinor,
  type BookingSchedule,
  type SetScheduleRequest,
} from "@ghar/contracts";
import { z } from "zod";
import { isValidCalendarDate } from "@/features/payments/dates";
import { minorToInputText, parseRupeesToPaise } from "@/features/quotations/money";

/** One row as typed. The amount is rupees text; it becomes paise only in buildSetScheduleBody. */
export interface InstalmentRowValues {
  label: string;
  dueDate: string;
  amount: string;
}

export interface ScheduleFormValues {
  rows: InstalmentRowValues[];
  reason: string;
}

export const EMPTY_ROW: InstalmentRowValues = { label: "", dueDate: "", amount: "" };

/** Rows to start from: the current revision's instalments, or one blank row for a first schedule. */
export function rowsFromSchedule(current: BookingSchedule["current"]): InstalmentRowValues[] {
  if (!current) return [{ ...EMPTY_ROW }];
  return current.instalments.map((instalment) => ({
    label: instalment.label,
    dueDate: instalment.dueDate,
    amount: minorToInputText(instalment.amountPaise, 2),
  }));
}

/**
 * Client-side checks for the schedule form: shape, positive amounts, due-date order (the same rule as the
 * contract), at most MAX_INSTALMENTS rows, and a reason when a schedule already exists. The server still decides
 * the total, the cancelled-booking rule and "unchanged".
 */
export function scheduleFormSchema(revising: boolean) {
  return z
    .object({
      rows: z
        .array(
          z.object({
            label: z
              .string()
              .trim()
              .min(1, "Enter a label.")
              .max(60, "Keep the label to 60 characters."),
            dueDate: z.string().superRefine((value, ctx) => {
              if (!isValidCalendarDate(value))
                ctx.addIssue({ code: "custom", message: "Enter a valid due date." });
            }),
            amount: z.string().superRefine((value, ctx) => {
              const parsed = parseRupeesToPaise(value);
              if (!parsed.ok) {
                ctx.addIssue({ code: "custom", message: parsed.message });
              } else if (parseMinor(parsed.value) === 0n) {
                ctx.addIssue({ code: "custom", message: "The amount must be more than zero." });
              }
            }),
          }),
        )
        .min(1, "Add at least one instalment.")
        .max(MAX_INSTALMENTS, `A schedule can have at most ${MAX_INSTALMENTS} instalments.`),
      reason: z.string().trim().max(1000, "Keep the reason to 1,000 characters."),
    })
    .superRefine((values, ctx) => {
      values.rows.forEach((row, index) => {
        const previous = values.rows[index - 1];
        if (
          previous &&
          isValidCalendarDate(previous.dueDate) &&
          isValidCalendarDate(row.dueDate) &&
          row.dueDate < previous.dueDate
        ) {
          ctx.addIssue({
            code: "custom",
            path: ["rows", index, "dueDate"],
            message: "Instalments must be in due date order. Move this row or change its date.",
          });
        }
      });
      if (revising) {
        if (values.reason.length === 0) {
          ctx.addIssue({
            code: "custom",
            path: ["reason"],
            message: "Enter a reason for the revision.",
          });
        } else if (values.reason.length < 5) {
          ctx.addIssue({
            code: "custom",
            path: ["reason"],
            message: "Keep the reason to at least 5 characters.",
          });
        }
      }
    });
}

/**
 * Builds the PUT body from values that passed scheduleFormSchema. `expectedRevision` is the revision the user
 * started editing (0 for none). The reason is sent only when revising. No total or coverage is sent.
 */
export function buildSetScheduleBody(
  values: ScheduleFormValues,
  expectedRevision: number,
  revising: boolean,
): SetScheduleRequest {
  const instalments = values.rows.map((row) => {
    const amount = parseRupeesToPaise(row.amount);
    if (!amount.ok) throw new Error("buildSetScheduleBody called with an unvalidated amount");
    return { label: row.label.trim(), dueDate: row.dueDate, amountPaise: amount.value };
  });
  return {
    expectedRevision,
    instalments,
    ...(revising ? { reason: values.reason.trim() } : {}),
  };
}

export interface ScheduleGuidance {
  /** matches: the rows add up to the total; short: still to allocate; over: more than the total. */
  kind: "matches" | "short" | "over";
  /** Absolute difference in paise (wire digits). "0" when matches. */
  amountPaise: string;
  /** Rows whose amount could not be read, left out of the running sum. */
  unreadable: number;
}

/**
 * Guidance only: the running difference between the booking total (from the server) and the amounts typed so
 * far. It is not a total the server will accept; the server's check decides. Integer paise via BigInt, no floats.
 */
export function scheduleGuidance(
  totalPaise: string,
  rows: readonly InstalmentRowValues[],
): ScheduleGuidance {
  let sum = 0n;
  let unreadable = 0;
  for (const row of rows) {
    const amount = parseRupeesToPaise(row.amount);
    if (amount.ok) sum += parseMinor(amount.value);
    else unreadable += 1;
  }
  const difference = parseMinor(totalPaise) - sum;
  if (difference === 0n) return { kind: "matches", amountPaise: "0", unreadable };
  const abs = difference < 0n ? -difference : difference;
  return {
    kind: difference > 0n ? "short" : "over",
    amountPaise: abs.toString(10),
    unreadable,
  };
}
