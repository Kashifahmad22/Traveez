/**
 * Locks, numbering and business-rule errors of the payment routes (FIN-001-BE, D-079). Lock order is the
 * booking first (it serialises every payment mutation of the booking, so the limits are checked against a
 * stable ledger), then the payment row, then the organisation row (receipt numbers, last, like booking
 * numbers). Receipt numbers are gapless: the counter moves in the same transaction as the RECEIVED write.
 */
import { NotFoundException } from "@nestjs/common";
import type { CancellationBusinessRuleCode, PaymentBusinessRuleCode } from "@ghar/contracts";
import { BusinessRuleException } from "../access/exceptions";
import type { Tx } from "../db/prisma.service";

/** A 422 BUSINESS_RULE_VIOLATION with one field error (empty path). Codes come from the contract. */
export function paymentRule(
  code: PaymentBusinessRuleCode | CancellationBusinessRuleCode,
  message: string,
): BusinessRuleException {
  return new BusinessRuleException([{ path: "", code, message }]);
}

/** Locks the payment row of the organisation (404 when missing). Called after the booking lock. */
export async function lockPayment(tx: Tx, organizationId: string, id: string): Promise<void> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "CustomerPayment"
     WHERE "id" = ${id}::uuid AND "organizationId" = ${organizationId}::uuid
     FOR UPDATE`;
  if (rows.length === 0) throw new NotFoundException();
}

/** Takes the next receipt sequence number of the organisation under the organisation row lock. */
export async function allocateReceiptSeq(tx: Tx, organizationId: string): Promise<number> {
  const rows = await tx.$queryRaw<{ n: number }[]>`
    UPDATE "Organization"
       SET "lastReceiptSeq" = "lastReceiptSeq" + 1
     WHERE "id" = ${organizationId}::uuid
    RETURNING "lastReceiptSeq" AS n`;
  const row = rows[0];
  if (!row) throw new NotFoundException();
  return row.n;
}

/** Receipt number: `R-<year>-<seq>`, the year of receipt in Asia/Kolkata, the sequence at least 4 digits. */
export function receiptNumberOf(year: number, seq: number): string {
  return `R-${year}-${String(seq).padStart(4, "0")}`;
}

/** Whether a unique violation names the payment idempotency key (Prisma P2002 or PostgreSQL 23505). */
export function isPaymentKeyViolation(e: unknown): boolean {
  const code = (e as { code?: unknown }).code;
  const text = JSON.stringify({
    message: (e as { message?: unknown }).message,
    meta: (e as { meta?: unknown }).meta,
  });
  if (code !== "P2002" && !text.includes("23505")) return false;
  return text.includes("idempotencyKey");
}
