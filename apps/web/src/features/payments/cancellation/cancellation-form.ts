import { setCancellationSettlementRequestSchema } from "@ghar/contracts";
import type { SetCancellationSettlementRequest } from "@ghar/contracts";
import { z } from "zod";
import { parseRupeesToPaise } from "@/features/quotations/money";

export const CHARGE_REASON_MIN = 5;
export const CHARGE_REASON_MAX = 500;

export interface CancellationFormValues {
  charge: string;
  reason: string;
}

export function emptyCancellationValues(chargeText = ""): CancellationFormValues {
  return { charge: chargeText, reason: "" };
}

/**
 * Client-side shape checks only: the charge is a rupee amount (0 allowed) and the reason is 5 to 500 characters.
 * The server decides whether the charge is within the booking total and whether the booking is cancelled.
 */
export const cancellationFormSchema = z
  .object({
    charge: z.string(),
    reason: z.string(),
  })
  .superRefine((values, ctx) => {
    const parsed = parseRupeesToPaise(values.charge);
    if (!parsed.ok) {
      ctx.addIssue({ code: "custom", path: ["charge"], message: parsed.message });
    }
    const reason = values.reason.trim();
    if (reason.length < CHARGE_REASON_MIN) {
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: `Give a reason of at least ${CHARGE_REASON_MIN} characters.`,
      });
    } else if (reason.length > CHARGE_REASON_MAX) {
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: `Keep the reason to ${CHARGE_REASON_MAX} characters.`,
      });
    }
  });

/**
 * Builds the request from values that passed cancellationFormSchema. expectedRevision is the revision the page
 * shows now (0 when no charge is recorded), so a change made by someone else is refused with 409.
 */
export function buildCancellationBody(
  values: CancellationFormValues,
  currentRevision: number,
): SetCancellationSettlementRequest {
  const parsed = parseRupeesToPaise(values.charge);
  if (!parsed.ok) throw new Error("buildCancellationBody called with an unvalidated charge");
  return setCancellationSettlementRequestSchema.parse({
    chargePaise: parsed.value,
    reason: values.reason.trim(),
    expectedRevision: currentRevision,
  });
}
