/**
 * Row lock and business-rule helpers of every supplier mutation (SUP-1-BE). Call lockSupplier first
 * inside the transaction: the supplier row is locked FOR UPDATE and its state is read under the lock.
 * The family check repeats the scoped load, so a lock can never reach another family's row.
 */
import { NotFoundException } from "@nestjs/common";
import {
  type SupplierBusinessRuleCode,
  type SupplierCategory,
  type SupplierFamily,
} from "@ghar/contracts";
import { BusinessRuleException } from "../access/exceptions";
import type { Tx } from "../db/prisma.service";
import { familyCategories } from "./supplier-access.service";

export interface SupplierLockState {
  id: string;
  category: SupplierCategory;
  version: number;
  archivedAt: Date | null;
}

/** A 422 BUSINESS_RULE_VIOLATION with one field error (empty path). Codes come from the contract. */
export function supplierBusinessRule(
  code: SupplierBusinessRuleCode,
  message: string,
): BusinessRuleException {
  return new BusinessRuleException([{ path: "", code, message }]);
}

/** Locks the supplier row and returns its state under the lock (404 outside the family). */
export async function lockSupplier(
  tx: Tx,
  organizationId: string,
  family: SupplierFamily,
  id: string,
): Promise<SupplierLockState> {
  const rows = await tx.$queryRaw<SupplierLockState[]>`
    SELECT "id", "category", "version", "archivedAt"
      FROM "Supplier"
     WHERE "id" = ${id}::uuid AND "organizationId" = ${organizationId}::uuid
     FOR UPDATE`;
  const row = rows[0];
  if (!row || !familyCategories(family).includes(row.category)) throw new NotFoundException();
  return row;
}

/** For a mutation that changes an active supplier: 422 `supplier_archived` while archived. */
export async function lockSupplierActive(
  tx: Tx,
  organizationId: string,
  family: SupplierFamily,
  id: string,
): Promise<SupplierLockState> {
  const row = await lockSupplier(tx, organizationId, family, id);
  if (row.archivedAt !== null) {
    throw supplierBusinessRule("supplier_archived", "Restore the supplier before changing it");
  }
  return row;
}
