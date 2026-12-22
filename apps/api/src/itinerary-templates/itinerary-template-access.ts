/**
 * Record rules for itinerary templates (ENG-3-BE, D-089). Templates are shared organisation
 * reference data: every `itineraries.view` holder reads and uses them (no record scope). Changing one
 * (edit, day plan, archive, restore) needs the caller to be its creator or to hold the route's
 * `itineraries.*` key at scope `all` (the owner always does). Otherwise 403 naming the key.
 */
import type { PermissionKey } from "@ghar/contracts";
import { type Principal, scopeOf } from "../access/access-core";
import { PermissionDeniedException } from "../access/exceptions";

/** True when the caller may change a template with `key`: its creator, or the key at scope all. */
export function canChangeTemplate(
  p: Principal,
  key: PermissionKey,
  row: { createdById: string },
): boolean {
  return row.createdById === p.employeeId || scopeOf(p, key) === "all";
}

/** 403 naming `key` when the caller may not change the template (the guard already checked `key`). */
export function assertCanChangeTemplate(
  p: Principal,
  key: PermissionKey,
  row: { createdById: string },
): void {
  if (!canChangeTemplate(p, key, row)) throw new PermissionDeniedException(key);
}
