import type { DashboardActivityItem, DashboardSummary } from "@ghar/contracts";
import { uid } from "./admin-fixtures";

export const DASHBOARD_GENERATED_AT = "2026-12-06T08:00:00.000Z";

/** Owner response: team (scope all) and recent activity. */
export function ownerDashboard(overrides: Partial<DashboardSummary> = {}): DashboardSummary {
  return {
    generatedAt: DASHBOARD_GENERATED_AT,
    team: {
      scope: "all",
      headcount: { total: 12, active: 9, invited: 2, suspended: 0, deactivated: 1 },
      invitations: { pending: 1, expired: 1 },
    },
    recentActivity: {
      items: [
        activityItem({ id: uid(101), action: "PERMISSIONS_CHANGED", actorName: "Asha Verma" }),
        activityItem({
          id: uid(102),
          action: "LOGOUT",
          category: "authentication",
          module: null,
          actorName: null,
          entityType: "User",
        }),
      ],
    },
    ...overrides,
  };
}

/** A department-scoped admin: team only. */
export function departmentDashboard(): DashboardSummary {
  return {
    generatedAt: DASHBOARD_GENERATED_AT,
    team: {
      scope: "department",
      headcount: { total: 3, active: 2, invited: 1, suspended: 0, deactivated: 0 },
      invitations: { pending: 0, expired: 1 },
    },
  };
}

/** A dashboard.view holder without employees.view: no sections. */
export function emptyDashboard(): DashboardSummary {
  return { generatedAt: DASHBOARD_GENERATED_AT };
}

export function activityItem(
  overrides: Partial<DashboardActivityItem> = {},
): DashboardActivityItem {
  return {
    id: uid(100),
    at: "2026-12-06T07:30:00.000Z",
    action: "PERMISSIONS_CHANGED",
    category: "permissions",
    module: "employees",
    actorName: "Asha Verma",
    entityType: "Employee",
    entityId: uid(200),
    ...overrides,
  };
}
