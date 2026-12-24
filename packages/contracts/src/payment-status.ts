/**
 * AC-15 (D-095): the payment status of a booking, without amounts. Orchestrator-owned.
 *
 * Every booking view (list and detail, COMMERCIAL and OPERATIONAL audience) carries `paymentStatus`:
 * the FIN-001 collection status (D-079; D-094 for cancelled bookings) and whether an instalment is
 * overdue (FIN-002, D-080; always false for a cancelled booking). Anyone who may see the booking sees it.
 * Nothing else about payments is in a booking view: no amount, date, receipt, method, schedule or
 * reference; those stay behind finance.* plus sensitive.customer_payments (GET /bookings/:id/payments).
 */
import { z } from "zod";
import { collectionStatusSchema, PAYMENT_VIEW_KEY } from "./payments.js";

export const bookingPaymentStatusSchema = z.strictObject({
  status: collectionStatusSchema,
  overdue: z.boolean(),
});
export type BookingPaymentStatus = z.infer<typeof bookingPaymentStatusSchema>;

/** The one payment key a booking view may carry, and only with exactly the shape above. */
export const PAYMENT_STATUS_KEY = "paymentStatus";

/**
 * Leak guard for tests: every key anywhere in `value` that names payment data (PAYMENT_VIEW_KEY), except a
 * `paymentStatus` whose value is a valid bookingPaymentStatusSchema (then its contents are not scanned).
 * A malformed `paymentStatus` is reported as "paymentStatus".
 */
export function paymentLeakKeys(value: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) {
      v.forEach(walk);
      return;
    }
    if (v === null || typeof v !== "object") return;
    for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
      if (k === PAYMENT_STATUS_KEY) {
        if (!bookingPaymentStatusSchema.safeParse(child).success) out.push(k);
        continue;
      }
      if (PAYMENT_VIEW_KEY.test(k)) out.push(k);
      walk(child);
    }
  };
  walk(value);
  return out;
}
