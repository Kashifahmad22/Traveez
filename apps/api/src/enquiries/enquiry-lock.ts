/**
 * Row locks and archive guards of every enquiry mutation (CRM-4-BE, D-072 (8)). Call them first inside
 * the transaction: the enquiry row is locked FOR UPDATE, its state is read under the lock, and only
 * then is the customer locked and checked (CRM-3 `lockCustomerActive`).
 */
import { NotFoundException } from "@nestjs/common";
import type { ENQUIRY_BUSINESS_RULE_CODES, EnquiryStatus } from "@ghar/contracts";
import { BusinessRuleException } from "../access/exceptions";
import { lockCustomerActive } from "../crm/crm-common";
import type { Tx } from "../db/prisma.service";

export type EnquiryBusinessRuleCode = (typeof ENQUIRY_BUSINESS_RULE_CODES)[number];

/** A 422 BUSINESS_RULE_VIOLATION with one field error (empty path). Codes come from the contract. */
export function enquiryBusinessRule(
  code: EnquiryBusinessRuleCode,
  message: string,
): BusinessRuleException {
  return new BusinessRuleException([{ path: "", code, message }]);
}

export interface EnquiryLockState {
  id: string;
  customerId: string;
  status: EnquiryStatus;
  version: number;
  archivedAt: Date | null;
}

/** Locks the enquiry row and returns its state under the lock (404 outside the organisation). */
export async function lockEnquiry(
  tx: Tx,
  organizationId: string,
  enquiryId: string,
): Promise<EnquiryLockState> {
  const rows = await tx.$queryRaw<EnquiryLockState[]>`
    SELECT "id", "customerId", "status", "version", "archivedAt"
      FROM "Enquiry"
     WHERE "id" = ${enquiryId}::uuid AND "organizationId" = ${organizationId}::uuid
     FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundException();
  return row;
}

/**
 * For a mutation that changes an active enquiry: 422 `enquiry_archived` while the enquiry is archived,
 * then 422 `customer_archived` while its customer is archived (restore included).
 */
export async function lockEnquiryActive(
  tx: Tx,
  organizationId: string,
  enquiryId: string,
): Promise<EnquiryLockState> {
  const row = await lockEnquiry(tx, organizationId, enquiryId);
  if (row.archivedAt !== null) {
    throw enquiryBusinessRule("enquiry_archived", "Restore the enquiry before changing it");
  }
  await lockCustomerActive(tx, organizationId, row.customerId);
  return row;
}
