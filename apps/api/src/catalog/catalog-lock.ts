/**
 * Row locks and business-rule helpers of the catalogue mutations (ENG-1-BE). Call the lock first
 * inside the transaction: the row is locked FOR UPDATE and its state is read under the lock. The
 * linked supplier is locked FOR SHARE while a link is written, so it cannot be archived or changed
 * underneath the check.
 */
import { NotFoundException } from "@nestjs/common";
import { type CATALOG_BUSINESS_RULE_CODES } from "@ghar/contracts";
import { BusinessRuleException } from "../access/exceptions";
import type { Tx } from "../db/prisma.service";

export interface CatalogLockState {
  id: string;
  version: number;
  archivedAt: Date | null;
  supplierId: string;
}

/** A 422 BUSINESS_RULE_VIOLATION with one field error (empty path). Codes come from the contract. */
export function catalogBusinessRule(
  code: (typeof CATALOG_BUSINESS_RULE_CODES)[number],
  message: string,
): BusinessRuleException {
  return new BusinessRuleException([{ path: "", code, message }]);
}

/** Locks one hotel of the organisation (404 when missing); returns its state under the lock. */
export async function lockHotel(
  tx: Tx,
  organizationId: string,
  id: string,
): Promise<CatalogLockState> {
  const rows = await tx.$queryRaw<CatalogLockState[]>`
    SELECT "id", "version", "archivedAt", "supplierId"
      FROM "Hotel"
     WHERE "id" = ${id}::uuid AND "organizationId" = ${organizationId}::uuid
     FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundException();
  return row;
}

/** Locks one vehicle of the organisation (404 when missing); returns its state under the lock. */
export async function lockVehicle(
  tx: Tx,
  organizationId: string,
  id: string,
): Promise<CatalogLockState> {
  const rows = await tx.$queryRaw<CatalogLockState[]>`
    SELECT "id", "version", "archivedAt", "supplierId"
      FROM "Vehicle"
     WHERE "id" = ${id}::uuid AND "organizationId" = ${organizationId}::uuid
     FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundException();
  return row;
}

/** Shares the supplier row while a catalogue record is linked to it (see the module comment). */
export async function shareSupplier(
  tx: Tx,
  organizationId: string,
  supplierId: string,
): Promise<void> {
  await tx.$queryRaw`
    SELECT "id" FROM "Supplier"
     WHERE "id" = ${supplierId}::uuid AND "organizationId" = ${organizationId}::uuid
     FOR SHARE`;
}
