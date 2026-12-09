/**
 * Locks, numbering and business-rule errors of the quotation mutations (QUO-001-BE, D-076). Lock order
 * matches the itinerary builder (ENG-2) so the two never deadlock: the enquiry (FOR SHARE), its
 * customer (FOR SHARE), the itinerary (FOR UPDATE), then the quotation (FOR UPDATE). The organisation
 * row is locked last, only while a quotation number is allocated.
 */
import { NotFoundException } from "@nestjs/common";
import { type QUOTATION_BUSINESS_RULE_CODES } from "@ghar/contracts";
import { BusinessRuleException } from "../access/exceptions";
import type { Tx } from "../db/prisma.service";

export type QuotationBusinessRuleCode = (typeof QUOTATION_BUSINESS_RULE_CODES)[number];

/** A 422 BUSINESS_RULE_VIOLATION with one field error (empty path). Codes come from the contract. */
export function quotationRule(
  code: QuotationBusinessRuleCode,
  message: string,
): BusinessRuleException {
  return new BusinessRuleException([{ path: "", code, message }]);
}

export interface QuotationLockState {
  id: string;
  version: number;
  itineraryId: string;
  enquiryId: string;
}

/** Locks one quotation of the organisation (404 when missing) and returns its state under the lock. */
export async function lockQuotation(
  tx: Tx,
  organizationId: string,
  id: string,
): Promise<QuotationLockState> {
  const rows = await tx.$queryRaw<QuotationLockState[]>`
    SELECT "id", "version", "itineraryId", "enquiryId" FROM "Quotation"
     WHERE "id" = ${id}::uuid AND "organizationId" = ${organizationId}::uuid
     FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundException();
  return row;
}

/**
 * Takes the next quotation sequence number of the organisation. The counter only grows (it is bumped
 * under the organisation row lock; a rolled-back transaction gives its number back), so no number is
 * ever reused. Raw SQL on purpose: the organisation row has no updatedAt trigger to satisfy.
 */
export async function allocateQuotationSeq(tx: Tx, organizationId: string): Promise<number> {
  const rows = await tx.$queryRaw<{ n: number }[]>`
    UPDATE "Organization"
       SET "lastQuotationSeq" = "lastQuotationSeq" + 1
     WHERE "id" = ${organizationId}::uuid
    RETURNING "lastQuotationSeq" AS n`;
  const row = rows[0];
  if (!row) throw new NotFoundException();
  return row.n;
}

/** Quotation number: `Q-<year>-<seq>`, the year of creation in Asia/Kolkata, the sequence at least 4 digits. */
export function quotationNumber(year: number, seq: number): string {
  return `Q-${year}-${String(seq).padStart(4, "0")}`;
}

/** Calendar year of an instant in Asia/Kolkata (the agency's business time zone). */
export function kolkataYear(at: Date): number {
  return Number(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric" }).format(at),
  );
}

/** Today's calendar date (YYYY-MM-DD) in Asia/Kolkata: the quote date of every engine run. */
export function kolkataToday(at: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}
