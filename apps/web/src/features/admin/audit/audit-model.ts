import {
  AUDIT_ACTIONS,
  AUDIT_CATEGORIES,
  auditCategorySchema,
  type auditQuerySchema,
  type AuditEvent,
  idSchema,
  MODULES,
  moduleSchema,
  type Module,
} from "@ghar/contracts";
import type { In } from "../api/admin-api";
import { MODULE_LABELS } from "../access/access-model";

/**
 * Pure model for the audit log and access review screens. Nothing here infers an event: labels are
 * formatting of the keys the API returned, and the diff only compares top-level fields of before/after.
 */

export const AUDIT_PAGE_SIZE = 25;

export const CATEGORY_LABELS: Record<AuditCategory, string> = {
  authentication: "Authentication",
  lifecycle: "Employee lifecycle",
  permissions: "Permissions",
  assignments: "Assignments",
  departments: "Departments",
  templates: "Templates",
  access_review: "Access review",
  tax: "Tax",
  finance: "Finance",
  customers: "Customers",
  suppliers: "Suppliers",
  system: "System",
};

export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

/** Filters as the URL carries them. Dates are calendar dates (YYYY-MM-DD) in IST. */
export interface AuditFilters {
  category: AuditCategory | undefined;
  action: string | undefined;
  module: Module | undefined;
  employeeId: string | undefined;
  actorEmployeeId: string | undefined;
  from: string | undefined;
  to: string | undefined;
}

export type AuditQueryInput = In<typeof auditQuerySchema>;

/** URL parameter names. Short and stable so bookmarks keep working. */
export const AUDIT_PARAM = {
  category: "category",
  action: "action",
  module: "module",
  employee: "employee",
  actor: "actor",
  from: "from",
  to: "to",
} as const;

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;
const IST_OFFSET = "+05:30";

export function isCalendarDate(value: string | null): value is string {
  if (value === null || !CALENDAR_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** A registry key from AUDIT_ACTIONS. Unknown keys from a hand-edited URL are ignored. */
export function isAuditActionKey(value: string | null): value is keyof typeof AUDIT_ACTIONS {
  return value !== null && Object.prototype.hasOwnProperty.call(AUDIT_ACTIONS, value);
}

/** Reads the URL. Invalid values fall back to "no filter"; nothing is kept in browser storage. */
export function parseAuditFilters(params: URLSearchParams): AuditFilters {
  const category = auditCategorySchema.safeParse(params.get(AUDIT_PARAM.category));
  const action = params.get(AUDIT_PARAM.action);
  const module = moduleSchema.safeParse(params.get(AUDIT_PARAM.module));
  const employee = idSchema.safeParse(params.get(AUDIT_PARAM.employee));
  const actor = idSchema.safeParse(params.get(AUDIT_PARAM.actor));
  const from = params.get(AUDIT_PARAM.from);
  const to = params.get(AUDIT_PARAM.to);
  return {
    category: category.success ? category.data : undefined,
    action: isAuditActionKey(action) ? action : undefined,
    module: module.success ? module.data : undefined,
    employeeId: employee.success ? employee.data : undefined,
    actorEmployeeId: actor.success ? actor.data : undefined,
    from: isCalendarDate(from) ? from : undefined,
    to: isCalendarDate(to) ? to : undefined,
  };
}

/** Copy of the params with the patch applied; an undefined or empty value removes the key. */
export function withAuditFilters(
  params: URLSearchParams,
  patch: Partial<Record<keyof typeof AUDIT_PARAM, string | undefined>>,
): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const [name, value] of Object.entries(patch)) {
    if (value === undefined || value === "") next.delete(name);
    else next.set(name, value);
  }
  return next;
}

/** "From" after "To" is a mistake the user can fix; the query is not sent until it is. */
export function dateRangeError(filters: AuditFilters): string | undefined {
  if (filters.from && filters.to && filters.from > filters.to) {
    return "“From” must be on or before “To”.";
  }
  return undefined;
}

/** Start of an IST calendar day as a UTC instant (the API takes instants). */
export function istDayStart(date: string): string {
  return new Date(`${date}T00:00:00${IST_OFFSET}`).toISOString();
}

/** End of an IST calendar day as a UTC instant, inclusive. */
export function istDayEnd(date: string): string {
  return new Date(`${date}T23:59:59.999${IST_OFFSET}`).toISOString();
}

/** The API query for the filters (no cursor and no limit; the caller adds those per page). */
export function toAuditQuery(filters: AuditFilters): AuditQueryInput {
  return {
    ...(filters.category ? { category: filters.category } : {}),
    ...(filters.action ? { action: filters.action } : {}),
    ...(filters.module ? { module: filters.module } : {}),
    ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
    ...(filters.actorEmployeeId ? { actorEmployeeId: filters.actorEmployeeId } : {}),
    ...(filters.from ? { from: istDayStart(filters.from) } : {}),
    ...(filters.to ? { to: istDayEnd(filters.to) } : {}),
  };
}

/** "PERMISSIONS_CHANGED" → "Permissions changed". Formatting only; the meaning comes from the key. */
export function humanizeAction(key: string): string {
  const words = key.toLowerCase().split("_").filter(Boolean).join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export interface ActionGroup {
  category: AuditCategory;
  label: string;
  actions: string[];
}

/** Registry actions grouped by category, for the action filter. */
export function actionGroups(): ActionGroup[] {
  return AUDIT_CATEGORIES.map((category) => ({
    category,
    label: CATEGORY_LABELS[category],
    actions: Object.keys(AUDIT_ACTIONS).filter(
      (key) => AUDIT_ACTIONS[key as keyof typeof AUDIT_ACTIONS].category === category,
    ),
  })).filter((group) => group.actions.length > 0);
}

export const MODULE_OPTIONS: readonly { value: Module; label: string }[] = MODULES.map((value) => ({
  value,
  label: MODULE_LABELS[value],
}));

export function moduleLabel(module: AuditEvent["module"]): string {
  return module ? MODULE_LABELS[module] : "—";
}

export function actorLabel(event: Pick<AuditEvent, "actorName">): string {
  return event.actorName ?? "System";
}

// ---- Before / after ----------------------------------------------------------------------------

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface ChangedField {
  key: string;
  before: unknown;
  after: unknown;
}

/**
 * Top-level fields whose values differ between before and after. Only computed when both sides are
 * objects; anything else is shown as raw JSON instead.
 */
export function changedFields(before: unknown, after: unknown): ChangedField[] | undefined {
  if (!isPlainObject(before) || !isPlainObject(after)) return undefined;
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return keys
    .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map((key) => ({ key, before: before[key], after: after[key] }));
}

/** Pretty JSON for a before/after block. Rendered as text only. */
export function formatJson(value: unknown): string {
  if (value === undefined) return "Not recorded";
  return JSON.stringify(value, null, 2) ?? "Not recorded";
}

/** One value inside a changed-field row: short text for scalars, JSON for the rest. */
export function formatFieldValue(value: unknown): string {
  if (value === undefined) return "—";
  if (typeof value === "string") return value;
  return JSON.stringify(value) ?? "—";
}
