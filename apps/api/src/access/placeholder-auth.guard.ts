import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { RouteGuard } from "@ghar/contracts";
import { ROUTE_GUARD_KEY } from "./decorators";

/**
 * PLACEHOLDER. Global guard that only allows `@Public()` routes and rejects everything else with 401.
 * It is replaced by the real AuthGuard (session cookie, principal loading, permissionsVersion check,
 * PermissionGuard) in ORC-003 (c/d). Do not extend this class; swap the APP_GUARD provider instead.
 * Routes without guard metadata are denied too (deny by default); boot fails for them anyway.
 */
@Injectable()
export class PlaceholderAuthGuard implements CanActivate {
  // @Inject keeps the Reflector import a value import (DI metadata is emitted for it).
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const guard = this.reflector.getAllAndOverride<RouteGuard | undefined>(ROUTE_GUARD_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (guard?.kind === "public") return true;
    throw new UnauthorizedException();
  }
}
