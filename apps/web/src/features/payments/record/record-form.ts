import { PAYMENT_METHODS, parseMinor, type RecordPaymentRequest } from "@ghar/contracts";
import { z } from "zod";
import { parseRupeesToPaise } from "@/features/quotations/money";
import { isValidCalendarDate } from "../dates";

export const RECORD_STATUS_CHOICES = ["RECEIVED", "PENDING"] as const;

/** Raw form values, as typed. The amount is rupees text; it becomes paise only in buildRecordBody. */
export interface RecordFormValues {
  amount: string;
  method: string;
  status: (typeof RECORD_STATUS_CHOICES)[number];
  paidOn: string;
  reference: string;
  note: string;
}

/** Request body without the idempotency key (added at submit). */
export type RecordBody = Omit<RecordPaymentRequest, "idempotencyKey">;

export function emptyRecordValues(today: string): RecordFormValues {
  return { amount: "", method: "", status: "RECEIVED", paidOn: today, reference: "", note: "" };
}

/**
 * Client-side checks for the record form. The server still decides the business rules (balance due, cancelled
 * booking, future date); here only the shape, the amount above zero and "not in the future" are checked.
 */
export function recordFormSchema(today: string) {
  return z.object({
    amount: z.string().superRefine((value, ctx) => {
      const parsed = parseRupeesToPaise(value);
      if (!parsed.ok) {
        ctx.addIssue({ code: "custom", message: parsed.message });
      } else if (parseMinor(parsed.value) === 0n) {
        ctx.addIssue({ code: "custom", message: "The amount must be more than zero." });
      }
    }),
    method: z.string().superRefine((value, ctx) => {
      if (!(PAYMENT_METHODS as readonly string[]).includes(value)) {
        ctx.addIssue({ code: "custom", message: "Choose how the money was paid." });
      }
    }),
    status: z.enum(RECORD_STATUS_CHOICES),
    paidOn: z.string().superRefine((value, ctx) => {
      if (!isValidCalendarDate(value)) {
        ctx.addIssue({ code: "custom", message: "Enter a valid date." });
      } else if (value > today) {
        ctx.addIssue({ code: "custom", message: "The payment date cannot be in the future." });
      }
    }),
    reference: z.string().trim().max(100, "Keep the reference to 100 characters."),
    note: z.string().trim().max(1000, "Keep the note to 1,000 characters."),
  });
}

/**
 * FIN-007: the amount and date to ask the TCS preview about, or null while they are not valid yet or the status is
 * PENDING (TCS is taken when a payment becomes RECEIVED). Only shape checks; the server does the arithmetic.
 */
export function tcsPreviewArgs(
  values: Pick<RecordFormValues, "amount" | "paidOn" | "status">,
  today: string,
): { amountPaise: string; receivedOn: string } | null {
  if (values.status !== "RECEIVED") return null;
  const amount = parseRupeesToPaise(values.amount);
  if (!amount.ok || parseMinor(amount.value) === 0n) return null;
  if (!isValidCalendarDate(values.paidOn) || values.paidOn > today) return null;
  return { amountPaise: amount.value, receivedOn: values.paidOn };
}

/**
 * Builds the request body from values that already passed recordFormSchema. The amount is converted with the
 * shared string-only parser; an empty reference or note is left out of the body, never sent as "".
 */
export function buildRecordBody(values: RecordFormValues): RecordBody {
  const amount = parseRupeesToPaise(values.amount);
  if (!amount.ok) throw new Error("buildRecordBody called with an unvalidated amount");
  const reference = values.reference.trim();
  const note = values.note.trim();
  return {
    amountPaise: amount.value,
    method: values.method as RecordBody["method"],
    status: values.status,
    paidOn: values.paidOn,
    ...(reference === "" ? {} : { reference }),
    ...(note === "" ? {} : { note }),
  };
}
