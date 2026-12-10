/**
 * ORC-004 / AC-24: the routes the real application registers must match the reviewed matrix
 * exactly — same set of routes, same guard kind, same permission, same pending-session allowance.
 * A new route, a removed route or a changed decorator fails here until the matrix is updated.
 */
import type { INestApplication } from "@nestjs/common";
import { isPermissionKey } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listInventory } from "../../src/access/route-inventory";
import { ROUTES, routeKey } from "./support/route-matrix";
import { bootRealApp } from "./support/world";

let app: INestApplication;

beforeAll(async () => {
  app = await bootRealApp();
});
afterAll(async () => {
  await app.close();
});

const describeGuard = (g: { kind: string; permission?: string } | undefined) =>
  g === undefined ? "UNGUARDED" : g.kind === "permission" ? `permission:${g.permission}` : g.kind;

describe("route inventory × matrix", () => {
  it("the application registers exactly the reviewed 175 routes, with the reviewed guards", () => {
    const actual = listInventory(app)
      .map(
        (r) =>
          `${routeKey(r)} ${describeGuard(r.guard)}${r.allowPendingSession ? " +pending" : ""}`,
      )
      .sort();
    const expected = ROUTES.map(
      (r) => `${routeKey(r)} ${describeGuard(r.guard)}${r.allowPending ? " +pending" : ""}`,
    ).sort();
    expect(actual).toEqual(expected);
    expect(actual).toHaveLength(175);
  });

  it("the matrix itself is well-formed", () => {
    const keys = ROUTES.map(routeKey);
    expect(new Set(keys).size).toBe(keys.length);
    for (const r of ROUTES) {
      // Every :id route declares what the id refers to, and nothing else does.
      expect(r.path.includes(":id"), routeKey(r)).toBe(r.idKind !== undefined);
      if (r.guard.kind === "permission") expect(isPermissionKey(r.guard.permission)).toBe(true);
      // Only authenticated self-service routes are open to a no-grant employee.
      if (r.noGrant === "self" && r.guard.kind !== "public") {
        expect(r.guard.kind, routeKey(r)).toBe("authenticated");
        expect(r.path === "/me" || r.path.startsWith("/auth/"), routeKey(r)).toBe(true);
      }
      // Pending (password-only) sessions reach only the TOTP, CSRF and logout endpoints.
      if (r.allowPending) expect(r.path.startsWith("/auth/"), routeKey(r)).toBe(true);
      // Authenticated routes outside /auth and /me enforce a permission in the service.
      if (r.guard.kind === "authenticated" && r.noGrant === "denied")
        expect(r.serviceRequires, routeKey(r)).toBeDefined();
    }
  });

  it("only login, activation and health are public", () => {
    expect(
      ROUTES.filter((r) => r.guard.kind === "public")
        .map(routeKey)
        .sort(),
    ).toEqual(["GET /health", "POST /auth/activate", "POST /auth/login"]);
  });
});
