import {
  hasPermission,
  hasSensitive,
  permissionKey,
  SUPPLIER_FAMILIES,
  SUPPLIER_FAMILY_MODULE,
  type CurrentUser,
  type SupplierFamily,
} from "@ghar/contracts";

/**
 * Whether the supplier bills screens are shown at all: finance.view AND sensitive.supplier_payments (the API needs
 * both on every route). Cosmetic only; the API enforces it. Pay and cancel follow the bill's allowedActions, and
 * reversal follows each payment's canReverse.
 */
export function canSeeSupplierBills(user: CurrentUser): boolean {
  return (
    hasPermission(user, permissionKey("finance", "view")) &&
    hasSensitive(user, "sensitive.supplier_payments")
  );
}

/** Whether the caller may enter a new bill or a payment (finance.create + sensitive key). Cosmetic only. */
export function canCreateSupplierBill(user: CurrentUser): boolean {
  return (
    hasPermission(user, permissionKey("finance", "create")) &&
    hasSensitive(user, "sensitive.supplier_payments")
  );
}

/** The supplier families the caller may list (their `<module>.view`). Cosmetic only; the API filters the rows. */
export function reachableSupplierFamilies(user: CurrentUser): SupplierFamily[] {
  return SUPPLIER_FAMILIES.filter((family) =>
    hasPermission(user, permissionKey(SUPPLIER_FAMILY_MODULE[family], "view")),
  );
}
