/**
 * Row locks and state guards of the itinerary mutations (ENG-2-BE, D-075). Lock order is fixed to
 * avoid deadlocks: the enquiry first (FOR SHARE, or FOR UPDATE when an option number is allocated),
 * then its customer (FOR SHARE), then the itinerary (FOR UPDATE). Every guard reads the state under
 * the lock, never from a copy taken before the transaction.
 */
import { NotFoundException } from "@nestjs/common";
import { type ITINERARY_BUSINESS_RULE_CODES } from "@ghar/contracts";
import { BusinessRuleException } from "../access/exceptions";
import type { Tx } from "../db/prisma.service";

export type ItineraryBusinessRuleCode = (typeof ITINERARY_BUSINESS_RULE_CODES)[number];

/** A 422 BUSINESS_RULE_VIOLATION with one field error (empty path). Codes come from the contract. */
export function itineraryBusinessRule(
  code: ItineraryBusinessRuleCode,
  message: string,
): BusinessRuleException {
  return new BusinessRuleException([{ path: "", code, message }]);
}

export interface EnquiryState {
  archivedAt: Date | null;
  customerArchivedAt: Date | null;
}

export interface ItineraryLockState {
  id: string;
  enquiryId: string;
  version: number;
  archivedAt: Date | null;
}

/**
 * Locks the enquiry and its customer and returns their archive state. `forUpdate` is used when the
 * transaction allocates an option number (the counter lives on the enquiry row).
 */
export async function lockEnquiryState(
  tx: Tx,
  organizationId: string,
  enquiryId: string,
  forUpdate: boolean,
): Promise<EnquiryState> {
  const rows = forUpdate
    ? await tx.$queryRaw<{ archivedAt: Date | null; customerId: string }[]>`
        SELECT "archivedAt", "customerId" FROM "Enquiry"
         WHERE "id" = ${enquiryId}::uuid AND "organizationId" = ${organizationId}::uuid
         FOR UPDATE`
    : await tx.$queryRaw<{ archivedAt: Date | null; customerId: string }[]>`
        SELECT "archivedAt", "customerId" FROM "Enquiry"
         WHERE "id" = ${enquiryId}::uuid AND "organizationId" = ${organizationId}::uuid
         FOR SHARE`;
  const enquiry = rows[0];
  if (!enquiry) throw new NotFoundException();
  const customers = await tx.$queryRaw<{ archivedAt: Date | null }[]>`
    SELECT "archivedAt" FROM "Customer"
     WHERE "id" = ${enquiry.customerId}::uuid AND "organizationId" = ${organizationId}::uuid
     FOR SHARE`;
  return { archivedAt: enquiry.archivedAt, customerArchivedAt: customers[0]?.archivedAt ?? null };
}

/** True while the enquiry or its customer is archived (every itinerary write is then refused). */
export function enquiryClosed(s: EnquiryState): boolean {
  return s.archivedAt !== null || s.customerArchivedAt !== null;
}

/** 422 `enquiry_archived` when the enquiry or its customer is archived. */
export function assertEnquiryOpen(s: EnquiryState): void {
  if (enquiryClosed(s)) {
    throw itineraryBusinessRule(
      "enquiry_archived",
      "Restore the enquiry and its customer before changing its itineraries",
    );
  }
}

/** Locks one itinerary of the organisation (404 when missing) and returns its state under the lock. */
export async function lockItinerary(
  tx: Tx,
  organizationId: string,
  id: string,
): Promise<ItineraryLockState> {
  const rows = await tx.$queryRaw<ItineraryLockState[]>`
    SELECT "id", "enquiryId", "version", "archivedAt" FROM "Itinerary"
     WHERE "id" = ${id}::uuid AND "organizationId" = ${organizationId}::uuid
     FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundException();
  return row;
}

/** Shares one itinerary (a duplicate reads its days and items under this lock). */
export async function shareItinerary(
  tx: Tx,
  organizationId: string,
  id: string,
): Promise<ItineraryLockState> {
  const rows = await tx.$queryRaw<ItineraryLockState[]>`
    SELECT "id", "enquiryId", "version", "archivedAt" FROM "Itinerary"
     WHERE "id" = ${id}::uuid AND "organizationId" = ${organizationId}::uuid
     FOR SHARE`;
  const row = rows[0];
  if (!row) throw new NotFoundException();
  return row;
}

/**
 * Takes the next option number of an enquiry. The counter only grows (it is bumped inside the
 * enquiry lock, and a rolled-back transaction gives its number back), so no number is ever reused.
 * Raw SQL on purpose: the enquiry's own `updatedAt` and `version` are not touched.
 */
export async function allocateOptionNo(
  tx: Tx,
  organizationId: string,
  enquiryId: string,
): Promise<number> {
  const rows = await tx.$queryRaw<{ n: number }[]>`
    UPDATE "Enquiry"
       SET "lastItineraryOptionNo" = "lastItineraryOptionNo" + 1
     WHERE "id" = ${enquiryId}::uuid AND "organizationId" = ${organizationId}::uuid
    RETURNING "lastItineraryOptionNo" AS n`;
  const row = rows[0];
  if (!row) throw new NotFoundException();
  return row.n;
}
