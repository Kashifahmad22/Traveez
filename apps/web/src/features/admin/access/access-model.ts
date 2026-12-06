import {
  ACTIONS,
  MODULE_ACTIONS,
  MODULES,
  SCOPES,
  SENSITIVE_PERMISSIONS,
  isValidModuleAction,
  type Action,
  type Module,
  type PermissionGrant,
  type Scope,
  type SensitivePermission,
} from "@ghar/contracts";
import type { z } from "zod";
import type { delegationViolationSchema } from "@ghar/contracts";

/**
 * Pure model for the Access tab (orchestrator-owned). The registry (modules, actions per module,
 * scopes, sensitive keys) comes only from @ghar/contracts; this file adds display labels and the
 * conversions the grid needs. It never decides what a user may do: the API does that.
 */

/** Editable access state: one optional scope per valid module.action, sensitive keys, discount. */
export interface AccessDraft {
  /** `${module}.${action}` → scope. A missing key means "not granted". */
  grants: ReadonlyMap<string, Scope>;
  sensitive: ReadonlySet<SensitivePermission>;
  maxDiscountBps: number;
}

export function grantKey(module: Module, action: Action): string {
  return `${module}.${action}`;
}

export function draftFrom(snapshot: {
  grants: readonly PermissionGrant[];
  sensitive: readonly SensitivePermission[];
  maxDiscountBps: number;
}): AccessDraft {
  return {
    grants: new Map(snapshot.grants.map((g) => [grantKey(g.module, g.action), g.scope])),
    sensitive: new Set(snapshot.sensitive),
    maxDiscountBps: snapshot.maxDiscountBps,
  };
}

/** Grants in registry order (MODULES × ACTIONS), only valid module/action pairs. */
export function grantsFrom(draft: AccessDraft): PermissionGrant[] {
  const out: PermissionGrant[] = [];
  for (const module of MODULES) {
    for (const action of ACTIONS) {
      if (!isValidModuleAction(module, action)) continue;
      const scope = draft.grants.get(grantKey(module, action));
      if (scope !== undefined) out.push({ module, action, scope });
    }
  }
  return out;
}

/** Sensitive keys in registry order. */
export function sensitiveFrom(draft: AccessDraft): SensitivePermission[] {
  return SENSITIVE_PERMISSIONS.filter((s) => draft.sensitive.has(s));
}

export function snapshotFrom(draft: AccessDraft) {
  return {
    grants: grantsFrom(draft),
    sensitive: sensitiveFrom(draft),
    maxDiscountBps: draft.maxDiscountBps,
  };
}

export function withGrant(draft: AccessDraft, module: Module, action: Action, scope: Scope | null) {
  if (!isValidModuleAction(module, action)) return draft; // never create an invalid pair
  const grants = new Map(draft.grants);
  if (scope === null) grants.delete(grantKey(module, action));
  else grants.set(grantKey(module, action), scope);
  return { ...draft, grants };
}

export function withSensitive(draft: AccessDraft, key: SensitivePermission, on: boolean) {
  const sensitive = new Set(draft.sensitive);
  if (on) sensitive.add(key);
  else sensitive.delete(key);
  return { ...draft, sensitive };
}

export function moduleActions(module: Module): readonly Action[] {
  return MODULE_ACTIONS[module] as readonly Action[];
}

// ---- Labels (display only; keys are never typed by hand elsewhere) --------------------------

export const MODULE_LABELS: Record<Module, string> = {
  dashboard: "Dashboard",
  crm: "CRM",
  customers: "Customers",
  enquiries: "Enquiries",
  followups: "Follow-ups",
  hotels: "Hotels",
  transport: "Transport",
  suppliers: "Suppliers",
  itineraries: "Itineraries",
  quotations: "Quotations",
  bookings: "Bookings",
  operations: "Operations",
  finance: "Finance",
  gst: "GST",
  employees: "Employees",
  reports: "Reports",
  settings: "Settings",
};

export const ACTION_LABELS: Record<Action, string> = {
  view: "View",
  create: "Create",
  edit: "Edit",
  delete: "Archive",
  approve: "Approve",
  export: "Export",
  assign: "Assign",
};

export const SCOPE_LABELS: Record<Scope, string> = {
  own: "Own",
  assigned: "Assigned",
  department: "Department",
  all: "All",
};

export const SCOPE_HELP: Record<Scope, string> = {
  own: "Records they created",
  assigned: "Records assigned to them",
  department: "Records in their departments",
  all: "Every record in the organisation",
};

export const SENSITIVE_LABELS: Record<SensitivePermission, { label: string; help: string }> = {
  "sensitive.supplier_costs": {
    label: "Supplier costs",
    help: "Net costs paid to suppliers",
  },
  "sensitive.hotel_rates": { label: "Hotel rates", help: "Contracted hotel rates" },
  "sensitive.transport_costs": { label: "Transport costs", help: "Vendor transport costs" },
  "sensitive.margins": { label: "Margins", help: "Markup and margin on quotations" },
  "sensitive.profit": { label: "Profit", help: "Profit per booking and in totals" },
  "sensitive.financial_reports": {
    label: "Financial reports",
    help: "Revenue, profit and tax reports",
  },
  "sensitive.customer_payments": {
    label: "Customer payments",
    help: "Amounts received from customers",
  },
  "sensitive.supplier_payments": {
    label: "Supplier payments",
    help: "Amounts paid to suppliers",
  },
};

export { MODULES, SCOPES, SENSITIVE_PERMISSIONS, ACTIONS };

// ---- Discount: percent text <-> integer basis points, no floating point ---------------------

/** 1250 → "12.5", 1000 → "10", 5 → "0.05". */
export function bpsToPercentText(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const frac = bps % 100;
  if (frac === 0) return String(whole);
  return `${whole}.${String(frac).padStart(2, "0").replace(/0$/, "")}`;
}

/**
 * "12.5" → 1250. Accepts 0–100 with at most two decimals. Returns undefined for anything else.
 * Parsed as text so no floating-point value is ever involved.
 */
export function percentTextToBps(text: string): number | undefined {
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return undefined;
  const whole = Number(m[1]);
  const frac = Number((m[2] ?? "").padEnd(2, "0"));
  const bps = whole * 100 + frac;
  return bps <= 10_000 ? bps : undefined;
}

// ---- Delegation violations (from POST /employees/:id/access/preview) ------------------------

export type DelegationViolation = z.infer<typeof delegationViolationSchema>;

export function describeViolation(v: DelegationViolation): string {
  switch (v.code) {
    case "ACTOR_LACKS_EMPLOYEES_EDIT":
      return "You do not have permission to edit employee access.";
    case "TARGET_IS_OWNER":
      return "The owner's access cannot be changed.";
    case "SELF_EDIT":
      return "You cannot change your own access.";
    case "GRANT_EXCEEDS_ACTOR":
      return `You cannot grant ${v.key ?? "this permission"}${
        v.scope ? ` at scope "${v.scope}"` : ""
      } because it is beyond your own access.`;
    case "SENSITIVE_NOT_HELD":
      return `You cannot grant ${v.key ?? "this sensitive permission"} because you do not hold it.`;
    case "DISCOUNT_EXCEEDS_ACTOR":
      return `You cannot set a discount limit above your own (${bpsToPercentText(
        v.maxDiscountBps ?? 0,
      )}%).`;
  }
}
