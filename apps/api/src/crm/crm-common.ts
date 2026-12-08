/**
 * Shared rules of the CRM-3 modules (D-070; CRM-3-BE, orchestrator-owned visibility rules).
 *
 * - Every route first loads its customer within the caller's `customers.view` record scope through
 *   CustomerAccessService. Missing, foreign-organisation and out-of-scope ids answer the same 404.
 * - Customer-level mutations also need the record scope of their own key (`customers.edit`).
 * - Writes lock the customer row (`SELECT … FOR UPDATE`) inside their transaction, so the traveller
 *   limit and preference versions cannot be raced.
 */
import { NotFoundException } from "@nestjs/common";
import {
  type CrmBusinessRuleCode,
  decodeTimelineCursor,
  MAX_TRAVELLERS_PER_CUSTOMER,
  type PermissionKey,
  type TimelineKey,
} from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { BusinessRuleException, InvalidInputException } from "../access/exceptions";
import type { CustomerAccessService, CustomerRow } from "../customers/customer-access.service";
import type { Tx } from "../db/prisma.service";

/** Allowed clock skew for "not in the future" (the contract uses the same value). */
export const FUTURE_SKEW_MS = 5 * 60_000;

/** Request metadata for audit rows (see common/request-meta.ts). */
export interface CrmMeta {
  ip?: string | undefined;
  requestId?: string | undefined;
}

/**
 * Loads the customer within the caller's customers.view scope. `also` adds the record-scope check
 * of a second key (e.g. customers.edit for a customer-level mutation). Anything else: 404.
 */
export async function scopedCustomer(
  access: CustomerAccessService,
  p: Principal,
  customerId: string,
  also?: PermissionKey,
): Promise<CustomerRow> {
  const row = await access.loadScoped(p, "customers.view", customerId);
  if (also !== undefined && !(await access.canAccess(p, also, row))) {
    throw new NotFoundException();
  }
  return row;
}

/** Holds the customer row lock until the transaction ends. */
export async function lockCustomer(
  tx: Tx,
  organizationId: string,
  customerId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "Customer" WHERE "id" = ${customerId}::uuid AND "organizationId" = ${organizationId}::uuid FOR UPDATE`;
}

/** A 422 BUSINESS_RULE_VIOLATION with one field error (empty path). Codes come from the contract. */
export function crmBusinessRule(code: CrmBusinessRuleCode, message: string): BusinessRuleException {
  return new BusinessRuleException([{ path: "", code, message }]);
}

/**
 * Locks the customer row and refuses a mutation on an archived customer (422 `customer_archived`).
 * Call it first inside the transaction: archiving the customer waits for the lock, so a mutation
 * cannot race it. The archived flag is read after the lock, not from a pre-transaction copy.
 */
export async function lockCustomerActive(
  tx: Tx,
  organizationId: string,
  customerId: string,
): Promise<void> {
  await lockCustomer(tx, organizationId, customerId);
  const c = await tx.customer.findFirst({
    where: { id: customerId, organizationId },
    select: { archivedAt: true },
  });
  if (!c) throw new NotFoundException();
  if (c.archivedAt !== null) {
    throw crmBusinessRule("customer_archived", "Restore the customer before changing its records");
  }
}

/** 422 for the 51st active traveller (create or restore). Code `traveller_limit_reached`. */
export function travellerLimitError(): BusinessRuleException {
  return crmBusinessRule(
    "traveller_limit_reached",
    `A customer can have at most ${MAX_TRAVELLERS_PER_CUSTOMER} travellers`,
  );
}

/** The UTC calendar date today, YYYY-MM-DD. */
export function todayUtc(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** Server re-check of "not in the future" for an instant (the contract checks it too). */
export function assertNotFutureInstant(iso: string, field: string): void {
  if (Date.parse(iso) > Date.now() + FUTURE_SKEW_MS) {
    throw new InvalidInputException([
      { path: field, code: "in_future", message: "Cannot be in the future" },
    ]);
  }
}

/** Server re-check of a date of birth: not in the future (UTC date). */
export function assertNotFutureDate(date: string | undefined, field: string): void {
  if (date !== undefined && date > todayUtc()) {
    throw new InvalidInputException([
      { path: field, code: "in_future", message: "Date of birth cannot be in the future" },
    ]);
  }
}

/**
 * Keyset position of a cursor this API issued (the query schema already refuses other cursors; this
 * is the same 400 for a service called directly).
 */
export function keysetOf(cursor: string | undefined): TimelineKey | null {
  if (cursor === undefined) return null;
  const key = decodeTimelineCursor(cursor);
  if (key === null) {
    throw new InvalidInputException([
      { path: "cursor", code: "invalid_cursor", message: "Unknown or malformed cursor" },
    ]);
  }
  return key;
}
