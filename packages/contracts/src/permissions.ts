/**
 * Canonical permission registry: the single source of truth for permission identifiers.
 * Mirrors docs/RBAC_PERMISSION_MATRIX.md (D-023). Frontend and backend MUST import from here.
 * Do not hard-code permission strings anywhere else.
 */
import { z } from "zod";

/** The 17 permission modules, exactly as listed by the business owner. */
export const MODULES = [
  "dashboard",
  "crm",
  "customers",
  "enquiries",
  "followups",
  "hotels",
  "transport",
  "suppliers",
  "itineraries",
  "quotations",
  "bookings",
  "operations",
  "finance",
  "gst",
  "employees",
  "reports",
  "settings",
] as const;
export type Module = (typeof MODULES)[number];

/** The 7 actions. `delete` means archive; financial documents are never deletable. */
export const ACTIONS = ["view", "create", "edit", "delete", "approve", "export", "assign"] as const;
export type Action = (typeof ACTIONS)[number];

/** Which actions are meaningful for each module (RBAC_PERMISSION_MATRIX "Keys" table). */
export const MODULE_ACTIONS = {
  dashboard: ["view"],
  crm: ["view", "create", "edit", "delete", "export"],
  customers: ["view", "create", "edit", "delete", "export", "assign"],
  enquiries: ["view", "create", "edit", "delete", "export", "assign"],
  followups: ["view", "create", "edit", "delete", "assign"],
  hotels: ["view", "create", "edit", "delete", "approve", "export", "assign"],
  transport: ["view", "create", "edit", "delete", "approve", "export", "assign"],
  suppliers: ["view", "create", "edit", "delete", "approve", "export", "assign"],
  itineraries: ["view", "create", "edit", "delete", "export", "assign"],
  quotations: ["view", "create", "edit", "delete", "approve", "export", "assign"],
  bookings: ["view", "create", "edit", "delete", "approve", "export", "assign"],
  operations: ["view", "create", "edit", "assign"],
  finance: ["view", "create", "edit", "approve", "export"],
  gst: ["view", "edit", "approve", "export"],
  employees: ["view", "create", "edit", "delete", "assign"],
  reports: ["view", "export"],
  settings: ["view", "edit"],
} as const satisfies Record<Module, readonly Action[]>;

type ActionsOf<M extends Module> = (typeof MODULE_ACTIONS)[M][number];

/** Union of every valid `module.action` key, e.g. "hotels.edit". */
export type PermissionKey = { [M in Module]: `${M}.${ActionsOf<M>}` }[Module];

/** Every valid permission key, in registry order. */
export const PERMISSION_KEYS: readonly PermissionKey[] = Object.freeze(
  MODULES.flatMap((m) =>
    (MODULE_ACTIONS[m] as readonly Action[]).map((a) => `${m}.${a}` as PermissionKey),
  ),
);

const PERMISSION_KEY_SET: ReadonlySet<string> = new Set(PERMISSION_KEYS);

export function isPermissionKey(value: unknown): value is PermissionKey {
  return typeof value === "string" && PERMISSION_KEY_SET.has(value);
}

export function isValidModuleAction(module: Module, action: Action): boolean {
  return (MODULE_ACTIONS[module] as readonly Action[]).includes(action);
}

export function permissionKey<M extends Module>(module: M, action: ActionsOf<M>): PermissionKey {
  return `${module}.${action}` as PermissionKey;
}

export function splitPermissionKey(key: PermissionKey): { module: Module; action: Action } {
  const [module, action] = key.split(".") as [Module, Action];
  return { module, action };
}

/** Record visibility scopes, from narrowest to widest. Order matters (see `scopeRank`). */
export const SCOPES = ["own", "assigned", "department", "all"] as const;
export type Scope = (typeof SCOPES)[number];

/** Numeric rank so callers can compare scopes: own < assigned < department < all. */
export function scopeRank(scope: Scope): number {
  return SCOPES.indexOf(scope);
}

/** The widest of the given scopes, or undefined for an empty list. */
export function widestScope(scopes: readonly Scope[]): Scope | undefined {
  let best: Scope | undefined;
  for (const s of scopes) if (best === undefined || scopeRank(s) > scopeRank(best)) best = s;
  return best;
}

/** The 8 sensitive-data permissions (boolean, no scope). */
export const SENSITIVE_PERMISSIONS = [
  "sensitive.supplier_costs",
  "sensitive.hotel_rates",
  "sensitive.transport_costs",
  "sensitive.margins",
  "sensitive.profit",
  "sensitive.financial_reports",
  "sensitive.customer_payments",
  "sensitive.supplier_payments",
] as const;
export type SensitivePermission = (typeof SENSITIVE_PERMISSIONS)[number];

export function isSensitivePermission(value: unknown): value is SensitivePermission {
  return typeof value === "string" && (SENSITIVE_PERMISSIONS as readonly string[]).includes(value);
}

// ---- Zod schemas -----------------------------------------------------------

export const moduleSchema = z.enum(MODULES);
export const actionSchema = z.enum(ACTIONS);
export const scopeSchema = z.enum(SCOPES);
export const sensitivePermissionSchema = z.enum(SENSITIVE_PERMISSIONS);
export const permissionKeySchema = z
  .string()
  .refine(isPermissionKey, { error: "Unknown permission key" })
  .transform((v) => v as PermissionKey);
