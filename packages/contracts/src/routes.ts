/**
 * Route inventory types (EMPLOYEE_ACCESS §8, test AC-24). The API exports its inventory using this
 * shape; authorization tests assert that every controller route is listed and guarded.
 */
import type { PermissionKey } from "./permissions.js";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type RouteGuard =
  | { kind: "public" }
  | { kind: "authenticated" }
  | { kind: "permission"; permission: PermissionKey }
  | { kind: "owner" };

export interface RouteRequirement {
  method: HttpMethod;
  /** Path relative to /api/v1, with `:param` placeholders, e.g. "/employees/:id/access". */
  path: string;
  guard: RouteGuard;
}
