import { hasPermission, hasSensitive, permissionKey, type CurrentUser } from "@ghar/contracts";

/**
 * Whether the invoice screens and the booking's Invoice section are shown at all: finance.view AND
 * sensitive.customer_payments (the API needs both on every invoice route). Cosmetic only; the API enforces it.
 */
export function canSeeInvoices(user: CurrentUser): boolean {
  return (
    hasPermission(user, permissionKey("finance", "view")) &&
    hasSensitive(user, "sensitive.customer_payments")
  );
}

/** Whether the caller may issue a draft invoice (finance.create + sensitive key). Cosmetic only. */
export function canIssueInvoice(user: CurrentUser): boolean {
  return (
    hasPermission(user, permissionKey("finance", "create")) &&
    hasSensitive(user, "sensitive.customer_payments")
  );
}
