/**
 * Locks, numbering and business-rule errors of the invoice routes (FIN-004-BE, D-092). Lock order: the booking
 * first (it serialises issues on the booking, so "one invoice per booking until fully credited" is checked against
 * a stable state), then the invoice (credit notes), then the document counter row (numbers, last). The counter and
 * the rows it numbers are written in one transaction: a rollback gives the number back, so numbers are gapless.
 */
import { NotFoundException } from "@nestjs/common";
import type { INVOICE_BUSINESS_RULE_CODES, InvoiceDocumentType } from "@ghar/contracts";
import { BusinessRuleException } from "../access/exceptions";
import type { Tx } from "../db/prisma.service";

export type InvoiceBusinessRuleCode = (typeof INVOICE_BUSINESS_RULE_CODES)[number];

/** A 422 BUSINESS_RULE_VIOLATION with one field error (empty path). Codes come from the contract. */
export function invoiceRule(code: InvoiceBusinessRuleCode, message: string): BusinessRuleException {
  return new BusinessRuleException([{ path: "", code, message }]);
}

/** Locks the invoice of the organisation (404 when missing) for the rest of the transaction. */
export async function lockInvoice(
  tx: Tx,
  organizationId: string,
  id: string,
): Promise<{
  id: string;
  bookingId: string;
  totalPaise: bigint;
  invoiceDate: Date;
  draft: boolean;
}> {
  const rows = await tx.$queryRaw<
    { id: string; bookingId: string; totalPaise: bigint; invoiceDate: Date; draft: boolean }[]
  >`
    SELECT "id", "bookingId", "totalPaise", "invoiceDate", "draft" FROM "Invoice"
     WHERE "id" = ${id}::uuid AND "organizationId" = ${organizationId}::uuid
     FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundException();
  return row;
}

/**
 * Takes the next number of a series (organisation, document type, draft flag, financial year). The row is created
 * on first use, then locked (`FOR UPDATE`) and bumped in the caller's transaction: gapless and never reused.
 */
export async function allocateDocumentSeq(
  tx: Tx,
  organizationId: string,
  documentType: InvoiceDocumentType,
  draft: boolean,
  fy: string,
): Promise<number> {
  await tx.$executeRaw`
    INSERT INTO "DocumentCounter" ("organizationId", "documentType", "draft", "fy", "lastSeq")
    VALUES (${organizationId}::uuid, ${documentType}::"InvoiceDocumentType", ${draft}, ${fy}, 0)
    ON CONFLICT DO NOTHING`;
  const locked = await tx.$queryRaw<{ lastSeq: number }[]>`
    SELECT "lastSeq" FROM "DocumentCounter"
     WHERE "organizationId" = ${organizationId}::uuid
       AND "documentType" = ${documentType}::"InvoiceDocumentType"
       AND "draft" = ${draft} AND "fy" = ${fy}
     FOR UPDATE`;
  const row = locked[0];
  if (!row) throw new Error("document counter missing after insert");
  await tx.$executeRaw`
    UPDATE "DocumentCounter" SET "lastSeq" = "lastSeq" + 1
     WHERE "organizationId" = ${organizationId}::uuid
       AND "documentType" = ${documentType}::"InvoiceDocumentType"
       AND "draft" = ${draft} AND "fy" = ${fy}`;
  return row.lastSeq + 1;
}

/** Whether a unique violation names the idempotency key of invoices or credit notes (P2002 or 23505). */
export function isInvoiceKeyViolation(e: unknown): boolean {
  const code = (e as { code?: unknown }).code;
  const text = JSON.stringify({
    message: (e as { message?: unknown }).message,
    meta: (e as { meta?: unknown }).meta,
  });
  if (code !== "P2002" && !text.includes("23505")) return false;
  return text.includes("idempotencyKey");
}
