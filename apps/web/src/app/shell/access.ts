import { type CurrentUser, hasPermission, hasSensitive } from "@ghar/contracts";
import { type NavGate, type NavGroup, NAV_GROUPS } from "./nav-config";

/**
 * Cosmetic only: hides navigation and shows the 403 state. The API enforces every permission.
 * The helpers return true for the owner, so no owner-specific branch is needed here.
 */
export function canSee(user: CurrentUser, gate: NavGate): boolean {
  if (!hasPermission(user, gate.key)) return false;
  return gate.sensitive === undefined || hasSensitive(user, gate.sensitive);
}

/** Sidebar groups the user can open. Groups with no visible item are dropped. */
export function visibleNav(user: CurrentUser): NavGroup[] {
  return NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => canSee(user, item.requires)),
  })).filter((group) => group.items.length > 0);
}
