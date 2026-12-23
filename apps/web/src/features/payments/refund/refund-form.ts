import {
  PAYMENT_METHODS,
  parseMinor,
  type CancellationSettlement,
  type Payment,
  type PaymentMethod,
  type PaymentReturnRequest,
} from "@ghar/contracts";
import { z } from "zod";
import { minorToInputText, parseRupeesToPaise } from "@/features/quotations/money";
import { isValidCalendarDate } from "../dates";
import { formatPaiseInr } from "../money";

export const RETURN_CHOICES = ["REFUND", "REVERSAL"] as const;
export const REASON_MIN = 5;
export const REASON_MAX = 1000;

export interface RefundFormValues {
  kind: (typeof RETURN_CHOICES)[number];
  amount: string;
  method: string;
  returnedOn: string;
  reference: string;
  reason: string;
}

/** Request body without the idempotency key. Distributive, so each kind keeps its own fields. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type ReturnBody = DistributiveOmit<PaymentReturnRequest, "idempotencyKey">;

export function emptyRefundValues(today: string): RefundFormValues {
  return { kind: "REFUND", amount: "", method: "", returnedOn: today, reference: "", reason: "" };
}

/**
 * Amount to prefill for a REFUND when a cancellation settlement says money is due back: the smaller of the
 * server's refund due and the server's refundable amount on this payment (a BigInt comparison, no other arithmetic).
 * Empty when nothing is due back, so the form behaves as before.
 */
export function refundPrefillAmount(
  payment: Pick<Payment, "refundablePaise">,
  cancellation: Pick<CancellationSettlement, "refundDuePaise"> | null | undefined,
): string {
  if (!cancellation) return "";
  const due = parseMinor(cancellation.refundDuePaise);
  const refundable = parseMinor(payment.refundablePaise);
  if (due <= 0n || refundable <= 0n) return "";
  return minorToInputText((due < refundable ? due : refundable).toString(), 2);
}

/**
 * Client-side checks. A refund amount is compared with the refundable amount the SERVER returned on the payment;
 * the client does not subtract anything itself. The server still refuses what it must (422 exceeds_refundable).
 */
export function refundFormSchema(input: { today: string; refundablePaise: string }) {
  return z
    .object({
      kind: z.enum(RETURN_CHOICES),
      amount: z.string(),
      method: z.string(),
      returnedOn: z.string(),
      reference: z.string(),
      reason: z.string(),
    })
    .superRefine((values, ctx) => {
      if (values.kind === "REFUND") {
        const parsed = parseRupeesToPaise(values.amount);
        if (!parsed.ok) {
          ctx.addIssue({ code: "custom", path: ["amount"], message: parsed.message });
        } else if (parseMinor(parsed.value) === 0n) {
          ctx.addIssue({
            code: "custom",
            path: ["amount"],
            message: "The refund must be more than zero.",
          });
        } else if (parseMinor(parsed.value) > parseMinor(input.refundablePaise)) {
          ctx.addIssue({
            code: "custom",
            path: ["amount"],
            message: `The refund cannot be more than ${formatPaiseInr(input.refundablePaise)}, the amount still refundable on this payment.`,
          });
        }
        if (!(PAYMENT_METHODS as readonly string[]).includes(values.method)) {
          ctx.addIssue({
            code: "custom",
            path: ["method"],
            message: "Choose how the money was returned.",
          });
        }
        if (!isValidCalendarDate(values.returnedOn)) {
          ctx.addIssue({ code: "custom", path: ["returnedOn"], message: "Enter a valid date." });
        } else if (values.returnedOn > input.today) {
          ctx.addIssue({
            code: "custom",
            path: ["returnedOn"],
            message: "The date returned cannot be in the future.",
          });
        }
        if (values.reference.trim().length > 100) {
          ctx.addIssue({
            code: "custom",
            path: ["reference"],
            message: "Keep the reference to 100 characters.",
          });
        }
      }
      const reason = values.reason.trim();
      if (reason.length < REASON_MIN) {
        ctx.addIssue({
          code: "custom",
          path: ["reason"],
          message: `Give a reason of at least ${REASON_MIN} characters.`,
        });
      } else if (reason.length > REASON_MAX) {
        ctx.addIssue({
          code: "custom",
          path: ["reason"],
          message: `Keep the reason to ${REASON_MAX} characters.`,
        });
      }
    });
}

/** Builds the body from values that passed refundFormSchema. A reversal carries no amount. */
export function buildReturnBody(values: RefundFormValues): ReturnBody {
  const reason = values.reason.trim();
  if (values.kind === "REVERSAL") return { kind: "REVERSAL", reason };
  const amount = parseRupeesToPaise(values.amount);
  if (!amount.ok) throw new Error("buildReturnBody called with an unvalidated amount");
  const reference = values.reference.trim();
  return {
    kind: "REFUND",
    amountPaise: amount.value,
    method: values.method as PaymentMethod,
    returnedOn: values.returnedOn,
    ...(reference === "" ? {} : { reference }),
    reason,
  };
}
