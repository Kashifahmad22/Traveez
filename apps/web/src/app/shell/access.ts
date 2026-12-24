import { type CurrentUser, hasPermission, hasSensitive } from "@ghar/contracts";
import { type NavGate, type NavGroup, NAV_GROUPS } from "./nav-config";

/**
 * Cosmetic only: hides navigation and shows the 403 state. The API enforces every permission.
 * The helpers return true for the owner. Owner-only screens (D-046) use the `ownerOnly` gate, which
 * mirrors the API's @OwnerOnly() through `isOwner` from /me.
 */
export function canSee(user: CurrentUser, gate: NavGate): boolean {
  if (gate.ownerOnly) return user.isOwner;
  if (!hasPermission(user, gate.key, gate.minScope)) return false;
  if (gate.sensitive !== undefined && !hasSensitive(user, gate.sensitive)) return false;
  if (gate.anySensitive !== undefined) {
    return gate.anySensitive.some((key) => hasSensitive(user, key));
  }
  return true;
}

/** Sidebar groups the user can open. Groups with no visible item are dropped. */
export function visibleNav(user: CurrentUser): NavGroup[] {
  return NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => canSee(user, item.requires)),
  })).filter((group) => group.items.length > 0);
}
