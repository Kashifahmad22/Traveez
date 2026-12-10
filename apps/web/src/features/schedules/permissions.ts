import { hasPermission, hasSensitive, permissionKey, type CurrentUser } from "@ghar/contracts";

/**
 * Whether the instalment schedule section and the due list are shown: finance.view AND
 * sensitive.customer_payments, the same gate as the Payments section (D-080, D-079). Cosmetic only; the API
 * enforces it. Setting a schedule is narrowed further by the server's `canEdit` flag (finance.edit, not CANCELLED).
 */
export function canSeeSchedules(user: CurrentUser): boolean {
  return (
    hasPermission(user, permissionKey("finance", "view")) &&
    hasSensitive(user, "sensitive.customer_payments")
  );
}
