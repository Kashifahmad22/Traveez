import { SetMetadata } from "@nestjs/common";
import { isPermissionKey, type PermissionKey, type RouteGuard } from "@ghar/contracts";

/** Metadata key under which every route stores its RouteGuard. Read by the guard and the inventory. */
export const ROUTE_GUARD_KEY = "ghar:route-guard";

/** No authentication required. Use sparingly (login, health, public enquiry form). */
export const Public = (): MethodDecorator & ClassDecorator =>
  SetMetadata(ROUTE_GUARD_KEY, { kind: "public" } satisfies RouteGuard);

/** Any valid, logged-in principal. Does not imply any module permission. */
export const Authenticated = (): MethodDecorator & ClassDecorator =>
  SetMetadata(ROUTE_GUARD_KEY, { kind: "authenticated" } satisfies RouteGuard);

/** Owner account only. */
export const OwnerOnly = (): MethodDecorator & ClassDecorator =>
  SetMetadata(ROUTE_GUARD_KEY, { kind: "owner" } satisfies RouteGuard);

/** Requires a module.action permission (any scope). Key must come from @ghar/contracts. */
export function Requires(permission: PermissionKey): MethodDecorator & ClassDecorator {
  if (!isPermissionKey(permission)) {
    throw new Error(`@Requires: unknown permission key "${String(permission)}"`);
  }
  return SetMetadata(ROUTE_GUARD_KEY, { kind: "permission", permission } satisfies RouteGuard);
}
