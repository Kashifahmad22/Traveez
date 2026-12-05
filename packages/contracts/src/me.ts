/**
 * GET /me: the authenticated user's identity and effective access.
 * Strict schema: any extra field (e.g. passwordHash, totpSecret, session token) fails validation,
 * so the API cannot accidentally leak credentials through this response.
 */
import { z } from "zod";
import { idSchema, instantSchema } from "./common.js";
import {
  departmentMembershipSchema,
  maxDiscountBpsSchema,
  sensitivePermissionListSchema,
} from "./access.js";
import {
  permissionKeySchema,
  scopeRank,
  scopeSchema,
  type PermissionKey,
  type Scope,
  type SensitivePermission,
} from "./permissions.js";

export const USER_STATUSES = ["INVITED", "ACTIVE", "SUSPENDED", "DEACTIVATED"] as const;
export const userStatusSchema = z.enum(USER_STATUSES);

/** One effective permission with the scope the user holds it at. */
export const effectivePermissionSchema = z.strictObject({
  key: permissionKeySchema,
  scope: scopeSchema,
});
export type EffectivePermission = z.infer<typeof effectivePermissionSchema>;

export const currentUserSchema = z
  .strictObject({
    userId: idSchema,
    employeeId: idSchema,
    name: z.string().min(1).max(150),
    email: z.email(),
    status: userStatusSchema,
    /** Primary administrator: implicit full access (D-031). */
    isOwner: z.boolean(),
    primaryDepartment: z
      .strictObject({ id: idSchema, name: z.string().min(1).max(100) })
      .nullable(),
    departments: z.array(departmentMembershipSchema),
    /** Effective module.action permissions with record visibility scope. Empty for the owner (implicit). */
    permissions: z.array(effectivePermissionSchema),
    sensitive: sensitivePermissionListSchema,
    maxDiscountBps: maxDiscountBpsSchema,
    /** Bumps on every access change; the UI refetches /me when an API response reports a newer version. */
    permissionsVersion: z.number().int().min(0),
    sessionExpiresAt: instantSchema,
  })
  .refine((u) => new Set(u.permissions.map((p) => p.key)).size === u.permissions.length, {
    error: "Duplicate effective permission",
    path: ["permissions"],
  });
export type CurrentUser = z.infer<typeof currentUserSchema>;

// ---- Helpers (usability only on the frontend; the backend enforces separately) --------------

/** Scope at which the user holds a permission, `"all"` for the owner, or undefined if not held. */
export function scopeFor(user: CurrentUser, key: PermissionKey): Scope | undefined {
  if (user.isOwner) return "all";
  return user.permissions.find((p) => p.key === key)?.scope;
}

/** True if the user holds `key`, optionally at least at `minScope`. */
export function hasPermission(user: CurrentUser, key: PermissionKey, minScope?: Scope): boolean {
  const s = scopeFor(user, key);
  if (s === undefined) return false;
  return minScope === undefined || scopeRank(s) >= scopeRank(minScope);
}

export function hasSensitive(user: CurrentUser, key: SensitivePermission): boolean {
  return user.isOwner || user.sensitive.includes(key);
}
