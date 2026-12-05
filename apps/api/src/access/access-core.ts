/**
 * Access-control core (docs/EMPLOYEE_ACCESS_AND_DATA_ISOLATION.md §4–§8). Pure functions, no I/O,
 * so every rule is unit-tested. Controllers/repositories call these. They never decide access themselves.
 */
import {
  diffAccess,
  scopeRank,
  type Module,
  type PermissionGrant,
  type PermissionKey,
  type Scope,
  type SensitivePermission,
} from "@ghar/contracts";

export interface Principal {
  userId: string;
  employeeId: string;
  organizationId: string;
  isOwner: boolean;
  /** Primary + additional department memberships. */
  departmentIds: readonly string[];
  grants: ReadonlyMap<PermissionKey, Scope>;
  sensitive: ReadonlySet<SensitivePermission>;
  maxDiscountBps: number;
  permissionsVersion: number;
}

// ---- Module/action evaluation ------------------------------------------------

export function scopeOf(p: Principal, key: PermissionKey): Scope | undefined {
  return p.isOwner ? "all" : p.grants.get(key);
}

export function can(p: Principal, key: PermissionKey): boolean {
  return scopeOf(p, key) !== undefined;
}

export function hasSensitive(p: Principal, key: SensitivePermission): boolean {
  return p.isOwner || p.sensitive.has(key);
}

// ---- Record scope ----------------------------------------------------------

export type ScopeFilter =
  | { kind: "all" }
  | { kind: "none" }
  | {
      kind: "restricted";
      employeeId: string;
      includeAssigned: boolean;
      departmentIds: readonly string[];
    };

/** Scope → abstract filter. `none` when the key is not granted (callers normally 403 before this). */
export function scopeFilter(p: Principal, key: PermissionKey): ScopeFilter {
  const s = scopeOf(p, key);
  if (s === undefined) return { kind: "none" };
  if (s === "all") return { kind: "all" };
  return {
    kind: "restricted",
    employeeId: p.employeeId,
    includeAssigned: scopeRank(s) >= scopeRank("assigned"),
    departmentIds: scopeRank(s) >= scopeRank("department") ? [...p.departmentIds] : [],
  };
}

/** Minimal shape every scoped record exposes for checks. */
export interface ScopedRecord {
  organizationId: string;
  ownerId: string | null;
  createdById: string | null;
  departmentId: string | null;
  /** Employees with an ACTIVE assignment (unassignedAt IS NULL). */
  activeAssigneeIds: readonly string[];
}

/** Record-level check, the in-memory twin of `scopeWhere`. Different organization → always false. */
export function canAccessRecord(p: Principal, key: PermissionKey, r: ScopedRecord): boolean {
  if (r.organizationId !== p.organizationId) return false;
  const f = scopeFilter(p, key);
  if (f.kind === "all") return true;
  if (f.kind === "none") return false;
  if (r.ownerId === f.employeeId || r.createdById === f.employeeId) return true;
  if (f.includeAssigned && r.activeAssigneeIds.includes(f.employeeId)) return true;
  return r.departmentId !== null && f.departmentIds.includes(r.departmentId);
}

/**
 * Prisma `where` fragment for a scoped model (fields ownerId, createdById, departmentId, organizationId).
 * Assignments live in ResourceAssignment (polymorphic), so callers pass the ids of records actively
 * assigned to the employee (loaded with one indexed query) as `assignedIds`.
 * Always AND this with the caller's own filters; filters can only narrow results.
 */
export function scopeWhere(
  p: Principal,
  key: PermissionKey,
  assignedIds: readonly string[] = [],
): Record<string, unknown> {
  const org = { organizationId: p.organizationId };
  const f = scopeFilter(p, key);
  if (f.kind === "all") return org;
  if (f.kind === "none") return { ...org, id: { in: [] } };
  const or: Record<string, unknown>[] = [{ ownerId: f.employeeId }, { createdById: f.employeeId }];
  if (f.includeAssigned && assignedIds.length > 0) or.push({ id: { in: [...assignedIds] } });
  if (f.departmentIds.length > 0) or.push({ departmentId: { in: [...f.departmentIds] } });
  return { ...org, OR: or };
}

// ---- Supplier category isolation (§4.5, D-027) ----------------------------

export const SUPPLIER_CATEGORIES = [
  "HOTEL",
  "TRANSPORT",
  "ACTIVITY",
  "DMC",
  "GUIDE",
  "VISA",
  "INSURANCE",
  "OTHER",
] as const;
export type SupplierCategory = (typeof SUPPLIER_CATEGORIES)[number];

export function supplierModule(category: SupplierCategory): Module {
  if (category === "HOTEL") return "hotels";
  if (category === "TRANSPORT") return "transport";
  return "suppliers";
}

/** Categories the principal may see for a given action; repositories add `category IN (...)`. */
export function visibleSupplierCategories(
  p: Principal,
  action: "view" | "create" | "edit" | "delete" | "approve" | "export" | "assign",
): SupplierCategory[] {
  return SUPPLIER_CATEGORIES.filter((c) =>
    can(p, `${supplierModule(c)}.${action}` as PermissionKey),
  );
}

// ---- Delegation guard (§5) -------------------------------------------------

export type DelegationViolation =
  | { code: "ACTOR_LACKS_EMPLOYEES_EDIT" }
  | { code: "TARGET_IS_OWNER" }
  | { code: "SELF_EDIT" }
  | { code: "GRANT_EXCEEDS_ACTOR"; key: string; scope: Scope }
  | { code: "SENSITIVE_NOT_HELD"; key: SensitivePermission }
  | { code: "DISCOUNT_EXCEEDS_ACTOR"; maxDiscountBps: number };

interface AccessSnapshot {
  grants: readonly PermissionGrant[];
  sensitive: readonly SensitivePermission[];
  maxDiscountBps: number;
}

/**
 * Validates that `actor` may change `target` from `before` to `after`.
 * The owner may change anyone except the owner. A delegated admin needs `employees.edit`, cannot edit
 * themselves or the owner, and every grant they add, remove or rescope (and every sensitive key and
 * discount value they touch) must be within their own authority.
 */
export function validateAccessChange(params: {
  actor: Principal;
  target: { employeeId: string; isOwner: boolean };
  before: AccessSnapshot;
  after: AccessSnapshot;
}): DelegationViolation[] {
  const { actor, target, before, after } = params;
  if (target.isOwner) return [{ code: "TARGET_IS_OWNER" }];
  if (actor.isOwner) return [];
  const v: DelegationViolation[] = [];
  if (!can(actor, "employees.edit")) return [{ code: "ACTOR_LACKS_EMPLOYEES_EDIT" }];
  if (actor.employeeId === target.employeeId) return [{ code: "SELF_EDIT" }];

  const d = diffAccess(before, after);
  const touched: { key: PermissionKey; scope: Scope }[] = [
    ...d.added.map((g) => ({ key: `${g.module}.${g.action}` as PermissionKey, scope: g.scope })),
    ...d.removed.map((g) => ({ key: `${g.module}.${g.action}` as PermissionKey, scope: g.scope })),
    ...d.scopeChanged.map((c) => ({
      key: `${c.module}.${c.action}` as PermissionKey,
      scope: scopeRank(c.from) > scopeRank(c.to) ? c.from : c.to,
    })),
  ];
  for (const t of touched) {
    const own = scopeOf(actor, t.key);
    if (own === undefined || scopeRank(own) < scopeRank(t.scope)) {
      v.push({ code: "GRANT_EXCEEDS_ACTOR", key: t.key, scope: t.scope });
    }
  }
  for (const s of [...d.sensitiveAdded, ...d.sensitiveRemoved]) {
    if (!hasSensitive(actor, s)) v.push({ code: "SENSITIVE_NOT_HELD", key: s });
  }
  if (d.maxDiscountBps) {
    const top = Math.max(d.maxDiscountBps.from, d.maxDiscountBps.to);
    if (top > actor.maxDiscountBps) v.push({ code: "DISCOUNT_EXCEEDS_ACTOR", maxDiscountBps: top });
  }
  return v;
}

// ---- Sensitive field projection (§6, D-026) -------------------------------

/**
 * Builds an output object containing only the fields the principal may see. Fields gated by a
 * sensitive key are omitted entirely (never null). `requires` lists the keys a field needs (ALL of them).
 */
export function projectFields<T extends Record<string, unknown>>(
  p: Principal,
  source: T,
  rules: { [K in keyof T]?: readonly SensitivePermission[] },
): Partial<T> {
  const out: Partial<T> = {};
  for (const k of Object.keys(source) as (keyof T)[]) {
    const req = rules[k];
    if (!req || req.every((s) => hasSensitive(p, s))) out[k] = source[k];
  }
  return out;
}
