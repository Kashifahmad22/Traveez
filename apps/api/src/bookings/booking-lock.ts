/**
 * Locks, numbering and business-rule errors of the booking mutations (BOOK-001-BE, D-078). Lock order
 * matches the quotation chain so the two never deadlock: the enquiry, then its customer, then the
 * quotation (conversion) or the booking (edits). Conversion takes the enquiry and customer FOR UPDATE
 * (the customer is updated by the conversion); edits take them FOR SHARE. The organisation row is
 * locked last, only while a booking number is allocated.
 */
import { NotFoundException } from "@nestjs/common";
import type { BOOKING_BUSINESS_RULE_CODES, BookingStatus } from "@ghar/contracts";
import { BusinessRuleException } from "../access/exceptions";
import type { Tx } from "../db/prisma.service";

export type BookingBusinessRuleCode = (typeof BOOKING_BUSINESS_RULE_CODES)[number];

/** A 422 BUSINESS_RULE_VIOLATION with one field error (empty path). Codes come from the contract. */
export function bookingRule(code: BookingBusinessRuleCode, message: string): BusinessRuleException {
  return new BusinessRuleException([{ path: "", code, message }]);
}

export type ChainMode = "UPDATE" | "SHARE";

/**
 * Locks the enquiry, then its customer, in the chain order. Returns whether either is archived; the
 * caller decides the error (`enquiry_archived` for both). 404 when the enquiry is missing.
 */
export async function lockEnquiryChain(
  tx: Tx,
  organizationId: string,
  enquiryId: string,
  customerId: string,
  mode: ChainMode,
): Promise<{ archived: boolean }> {
  const enquiry =
    mode === "UPDATE"
      ? await tx.$queryRaw<{ archivedAt: Date | null }[]>`
          SELECT "archivedAt" FROM "Enquiry"
           WHERE "id" = ${enquiryId}::uuid AND "organizationId" = ${organizationId}::uuid
           FOR UPDATE`
      : await tx.$queryRaw<{ archivedAt: Date | null }[]>`
          SELECT "archivedAt" FROM "Enquiry"
           WHERE "id" = ${enquiryId}::uuid AND "organizationId" = ${organizationId}::uuid
           FOR SHARE`;
  const customer =
    mode === "UPDATE"
      ? await tx.$queryRaw<{ archivedAt: Date | null }[]>`
          SELECT "archivedAt" FROM "Customer"
           WHERE "id" = ${customerId}::uuid AND "organizationId" = ${organizationId}::uuid
           FOR UPDATE`
      : await tx.$queryRaw<{ archivedAt: Date | null }[]>`
          SELECT "archivedAt" FROM "Customer"
           WHERE "id" = ${customerId}::uuid AND "organizationId" = ${organizationId}::uuid
           FOR SHARE`;
  const e = enquiry[0];
  const c = customer[0];
  if (!e || !c) throw new NotFoundException();
  return { archived: e.archivedAt !== null || c.archivedAt !== null };
}

export interface BookingLockState {
  id: string;
  status: BookingStatus;
  version: number;
  arrivalDetails: string | null;
  departureDetails: string | null;
  operationalNotes: string | null;
}

/** Locks one booking of the organisation (404 when missing) and returns its state under the lock. */
export async function lockBooking(
  tx: Tx,
  organizationId: string,
  id: string,
): Promise<BookingLockState> {
  const rows = await tx.$queryRaw<BookingLockState[]>`
    SELECT "id", "status", "version", "arrivalDetails", "departureDetails", "operationalNotes"
      FROM "Booking"
     WHERE "id" = ${id}::uuid AND "organizationId" = ${organizationId}::uuid
     FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundException();
  return row;
}

/**
 * Takes the next booking sequence number of the organisation under the organisation row lock. The
 * counter only grows, so no number is reused (same pattern as the quotation sequence).
 */
export async function allocateBookingSeq(tx: Tx, organizationId: string): Promise<number> {
  const rows = await tx.$queryRaw<{ n: number }[]>`
    UPDATE "Organization"
       SET "lastBookingSeq" = "lastBookingSeq" + 1
     WHERE "id" = ${organizationId}::uuid
    RETURNING "lastBookingSeq" AS n`;
  const row = rows[0];
  if (!row) throw new NotFoundException();
  return row.n;
}

/** Booking number: `B-<year>-<seq>`, the year of conversion in Asia/Kolkata, the sequence at least 4 digits. */
export function bookingNumber(year: number, seq: number): string {
  return `B-${year}-${String(seq).padStart(4, "0")}`;
}

/** Whether a database unique violation names the one-booking-per-version index (else the per-quotation one). */
export function isVersionUniqueViolation(e: unknown): boolean {
  const text = JSON.stringify({
    message: (e as { message?: unknown }).message,
    meta: (e as { meta?: unknown }).meta,
  });
  return text.includes("quotationVersionId");
}

/**
 * Whether an error is a unique violation of one of the two conversion indexes (Prisma P2002 or PostgreSQL
 * 23505). Other unique violations (for example a booking number) are not mapped and surface as errors.
 */
export function isBookingUniqueViolation(e: unknown): boolean {
  const code = (e as { code?: unknown }).code;
  const text = JSON.stringify({
    message: (e as { message?: unknown }).message,
    meta: (e as { meta?: unknown }).meta,
  });
  if (code !== "P2002" && !text.includes("23505")) return false;
  return text.includes("quotation");
}
