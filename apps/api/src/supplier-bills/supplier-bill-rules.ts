/**
 * Pure rules of supplier bills and payments (FIN-008-BE, D-091): bill-number normalisation (the duplicate key),
 * the request hash of an idempotent payment, and the date helpers. No I/O; unit-tested.
 */
import { createHash } from "node:crypto";
import type { RecordSupplierPaymentRequest } from "@ghar/contracts";

/**
 * The duplicate key of a bill number: case and spaces ignored. Only ASCII white space is removed, the same set
 * PostgreSQL's `\s` matches in the CHECK of the migration (a non-breaking space stays part of the number).
 */
export function normaliseBillNo(billNo: string): string {
  return billNo.toLowerCase().replace(/[ \t\n\r\f\v]+/g, "");
}

/**
 * SHA-256 of the canonical payment request (bill, amounts in integer form, date, method, reference, notes).
 * The idempotency key is not part of it: the key identifies the request, the hash tells a replay from a conflict.
 */
export function paymentRequestHash(billId: string, b: RecordSupplierPaymentRequest): string {
  const canonical = JSON.stringify([
    billId,
    BigInt(b.amountMinor).toString(),
    BigInt(b.tdsMinor).toString(),
    b.inrPaise === undefined ? null : BigInt(b.inrPaise).toString(),
    b.paidOn,
    b.method,
    b.reference,
    b.notes ?? null,
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}

/** A calendar date (YYYY-MM-DD) as the UTC midnight Date a DATE column stores. */
export const dateOf = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);

/** The YYYY-MM-DD of a DATE column read back from the database. */
export const dayOf = (d: Date): string => d.toISOString().slice(0, 10);
