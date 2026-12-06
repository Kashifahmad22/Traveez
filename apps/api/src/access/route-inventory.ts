import { type INestApplicationContext, Inject, Injectable, RequestMethod } from "@nestjs/common";
import { METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants";
import { DiscoveryService, MetadataScanner } from "@nestjs/core";
import type { HttpMethod, RouteGuard, RouteRequirement } from "@ghar/contracts";
import { ROUTE_GUARD_KEY } from "./decorators";
import { ALLOW_PENDING_SESSION_KEY } from "./request-auth.decorator";

/** A discovered route; `guard` is undefined when the handler is unguarded. */
export interface InventoryEntry {
  method: HttpMethod;
  path: string;
  guard: RouteGuard | undefined;
  /** True when the route accepts a password-only (TOTP pending) session. */
  allowPendingSession: boolean;
}

/** Maps Nest's numeric RequestMethod to the contract's HttpMethod names. */
const METHOD_NAMES: Partial<Record<RequestMethod, HttpMethod>> = {
  [RequestMethod.GET]: "GET",
  [RequestMethod.POST]: "POST",
  [RequestMethod.PUT]: "PUT",
  [RequestMethod.PATCH]: "PATCH",
  [RequestMethod.DELETE]: "DELETE",
};

/** Joins controller and handler paths into "/a/:id/b" form (no trailing slash, leading slash). */
function joinPaths(...parts: string[]): string {
  const joined = parts
    .flatMap((p) => p.split("/"))
    .filter((segment) => segment.length > 0)
    .join("/");
  return `/${joined}`;
}

/**
 * Lists every HTTP route of every controller with its guard metadata. Paths are relative to the
 * global prefix (api/v1). A handler without guard metadata is reported with `guard: undefined`.
 */
@Injectable()
export class RouteInventory {
  private readonly scanner = new MetadataScanner();

  // @Inject keeps the DiscoveryService import a value import (DI metadata is emitted for it).
  constructor(@Inject(DiscoveryService) private readonly discovery: DiscoveryService) {}

  list(): InventoryEntry[] {
    const routes: InventoryEntry[] = [];
    for (const wrapper of this.discovery.getControllers()) {
      const controllerClass = wrapper.metatype;
      if (!controllerClass) continue;
      const prototype = controllerClass.prototype as object;
      const controllerPath =
        (Reflect.getMetadata(PATH_METADATA, controllerClass) as string | undefined) ?? "";

      for (const name of this.scanner.getAllMethodNames(prototype)) {
        const handler = (prototype as Record<string, unknown>)[name];
        if (typeof handler !== "function") continue;
        const httpMethod = Reflect.getMetadata(METHOD_METADATA, handler) as
          RequestMethod | undefined;
        if (httpMethod === undefined) continue; // not an HTTP handler
        const method = METHOD_NAMES[httpMethod];
        if (!method) {
          // @All/@Head/@Options are not allowed: they would bypass the inventory. Fail loudly.
          throw new Error(
            `Unsupported HTTP method on ${controllerClass.name}.${name}; use GET/POST/PUT/PATCH/DELETE`,
          );
        }
        const handlerPath =
          (Reflect.getMetadata(PATH_METADATA, handler) as string | undefined) ?? "";
        const guard = Reflect.getMetadata(ROUTE_GUARD_KEY, handler) as RouteGuard | undefined;
        const allowPendingSession =
          Reflect.getMetadata(ALLOW_PENDING_SESSION_KEY, handler) === true ||
          Reflect.getMetadata(ALLOW_PENDING_SESSION_KEY, controllerClass) === true;
        routes.push({
          method,
          path: joinPaths(controllerPath, handlerPath),
          guard,
          allowPendingSession,
        });
      }
    }
    return routes.sort((a, b) => `${a.path} ${a.method}`.localeCompare(`${b.path} ${b.method}`));
  }
}

/** Full inventory (guard + pending-session allowance) of a booted app. Used by the ORC-004 suite. */
export function listInventory(app: Pick<INestApplicationContext, "get">): InventoryEntry[] {
  return app.get(RouteInventory, { strict: false }).list();
}

/** Resolves the inventory from a booted app. Used by createApp() and tests. */
export function listRoutes(app: Pick<INestApplicationContext, "get">): RouteRequirement[] {
  const inventory = app.get(RouteInventory, { strict: false });
  return inventory.list().map(({ method, path, guard }): RouteRequirement => {
    if (!guard) throw new Error(`Unguarded route: ${method} ${path}`);
    return { method, path, guard };
  });
}

/**
 * Boot-time assertion (EMPLOYEE_ACCESS §8, AC-24): every controller route must carry a RouteGuard.
 * Throws listing every offending route, so the app refuses to start.
 */
export function assertAllRoutesGuarded(app: Pick<INestApplicationContext, "get">): void {
  const inventory = app.get(RouteInventory, { strict: false });
  const unguarded = inventory
    .list()
    .filter((route) => route.guard === undefined)
    .map((route) => `${route.method} ${route.path}`);
  if (unguarded.length > 0) {
    throw new Error(
      `Routes without @Public(), @Authenticated(), @OwnerOnly() or @Requires(): ${unguarded.join(", ")}`,
    );
  }
}
