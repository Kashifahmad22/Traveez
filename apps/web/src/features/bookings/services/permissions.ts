import {
  bookingServiceCategoryFamily,
  hasPermission,
  permissionKey,
  SUPPLIER_FAMILY_MODULE,
  type BookingService,
  type CurrentUser,
  type SupplierFamily,
} from "@ghar/contracts";

/**
 * Whether the supplier confirmations section is shown at all: operations.view (the API needs it for
 * GET /bookings/:id/services). Cosmetic only; the API enforces it. Moves, edits and adds are narrowed by the
 * server's allowedTransitions, canEdit and canAdd.
 */
export function canSeeServices(user: CurrentUser): boolean {
  return hasPermission(user, permissionKey("operations", "view"));
}

/** Whether the caller can list one supplier family (hotel, transport or other suppliers). Cosmetic only. */
export function canListSupplierFamily(user: CurrentUser, family: SupplierFamily): boolean {
  return hasPermission(user, permissionKey(SUPPLIER_FAMILY_MODULE[family], "view"));
}

/** The supplier family a service's supplier must come from. */
export function familyOfService(service: Pick<BookingService, "category">): SupplierFamily {
  return bookingServiceCategoryFamily(service.category);
}
