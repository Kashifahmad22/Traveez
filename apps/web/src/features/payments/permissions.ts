import { hasPermission, hasSensitive, permissionKey, type CurrentUser } from "@ghar/contracts";

/**
 * Whether the payments section is shown at all: finance.view AND sensitive.customer_payments (the API needs both
 * for GET /bookings/:id/payments). Cosmetic only; the API enforces it. Recording, confirming and refunds are
 * narrowed further by the server's `canRecord` and `canReturn` flags.
 */
export function canSeePayments(user: CurrentUser): boolean {
  return (
    hasPermission(user, permissionKey("finance", "view")) &&
    hasSensitive(user, "sensitive.customer_payments")
  );
}
