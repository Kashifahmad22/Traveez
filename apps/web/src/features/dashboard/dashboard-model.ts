import type { Scope } from "@ghar/contracts";

/**
 * Display model for the dashboard area. Labels and formatting only: nothing here adds up figures or
 * infers a section. Totals and counts are displayed exactly as the API returned them.
 */

/** Label for the scope that bounded the team figures. Typed by Scope, so every contract value needs one. */
export const SCOPE_LABELS: Record<Scope, string> = {
  all: "All employees",
  department: "Your department",
  assigned: "Employees assigned to you",
  own: "Only you",
};

export function scopeLabel(scope: Scope): string {
  return SCOPE_LABELS[scope];
}

const COUNT_FORMAT = new Intl.NumberFormat("en-IN");

/** Integer count with Indian grouping (12,34,567). Never used for money. */
export function formatCount(value: number): string {
  return COUNT_FORMAT.format(value);
}

/** Route of the owner-only audit log (nav-config: Team > Audit log). */
export const AUDIT_LOG_PATH = "/team/audit";

export const DASHBOARD_EMPTY_MESSAGE =
  "No dashboard sections are available with your current permissions. Ask your administrator if you need team figures.";

export const NO_RECENT_ACTIVITY_MESSAGE = "No recent activity";
