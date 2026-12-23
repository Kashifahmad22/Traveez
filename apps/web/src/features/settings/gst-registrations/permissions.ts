import { hasPermission, permissionKey, type CurrentUser } from "@ghar/contracts";

/** Whether the caller may save a registration's address (gst.edit). Cosmetic only; the API enforces it. */
export function canEditGstRegistrations(user: CurrentUser): boolean {
  return hasPermission(user, permissionKey("gst", "edit"));
}
