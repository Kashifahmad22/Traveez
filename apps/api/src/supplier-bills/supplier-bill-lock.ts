/**
 * Row locks, business-rule errors and the idempotency-key check of the supplier bill routes (FIN-008-BE,
 * D-091). Lock order: the supplier row (creates, which serialises the duplicate check), then the bill row
 * (every payment, reversal and cancellation of one bill). The payment insert trigger locks the same bill row.
 */
import { NotFoundException } from "@nestjs/common";
import type { SUPPLIER_BILL_BUSINESS_RULE_CODES } from "@ghar/contracts";
import { BusinessRuleException } from "../access/exceptions";
import type { Tx } from "../db/prisma.service";

type SupplierBillBusinessRuleCode = (typeof SUPPLIER_BILL_BUSINESS_RULE_CODES)[number];

export interface BillLockState {
  id: string;
  supplierId: string;
  currency: string;
  amountMinor: bigint;
  cancelledAt: Date | null;
}

/** A 422 BUSINESS_RULE_VIOLATION with one field error (empty path). Codes come from the contract. */
export function supplierBillRule(
  code: SupplierBillBusinessRuleCode,
  message: string,
): BusinessRuleException {
  return new BusinessRuleException([{ path: "", code, message }]);
}

/** Locks the bill of the organisation (404 when missing) and returns its state under the lock. */
export async function lockBill(tx: Tx, organizationId: string, id: string): Promise<BillLockState> {
  const rows = await tx.$queryRaw<BillLockState[]>`
    SELECT "id", "supplierId", "currency", "amountMinor", "cancelledAt"
      FROM "SupplierBill"
     WHERE "id" = ${id}::uuid AND "organizationId" = ${organizationId}::uuid
     FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundException();
  return row;
}

/** Locks the supplier of the organisation (archived allowed). Null when missing or of another organisation. */
export async function lockSupplierRow(
  tx: Tx,
  organizationId: string,
  id: string,
): Promise<{ id: string } | null> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Supplier"
     WHERE "id" = ${id}::uuid AND "organizationId" = ${organizationId}::uuid
     FOR UPDATE`;
  return rows[0] ?? null;
}

/** Whether a unique violation names the payment idempotency key (Prisma P2002 or PostgreSQL 23505). */
export function isIdempotencyKeyViolation(e: unknown): boolean {
  const code = (e as { code?: unknown }).code;
  const text = JSON.stringify({
    message: (e as { message?: unknown }).message,
    meta: (e as { meta?: unknown }).meta,
  });
  if (code !== "P2002" && !text.includes("23505")) return false;
  return text.includes("idempotencyKey");
}
