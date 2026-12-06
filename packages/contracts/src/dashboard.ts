/**
 * BE-006 / FE-003: admin dashboard v1 (D-059). Orchestrator-owned.
 *
 * GET /api/v1/dashboard/summary  [@Requires("dashboard.view")]  → dashboardSummarySchema
 *
 * The route needs `dashboard.view`; without it the API answers 403. Each section then has its own rule,
 * and a section the caller may not see is ABSENT from the response (never null, never zero-filled,
 * D-026):
 *   team            present only when the caller holds `employees.view`. Every number counts only
 *                   employees inside the caller's `employees.view` record scope (the same scope as
 *                   GET /employees), so out-of-scope employees never contribute.
 *   recentActivity  present only for the organisation owner (D-046: the audit log is owner-only).
 * The scope attached to `dashboard.view` itself does not narrow these sections in v1; each section
 * follows the permission of the data it counts (EMPLOYEE_ACCESS §5: aggregates go through the same
 * scope as lists).
 *
 * No money, supplier, margin, payment or tax data is part of this contract.
 */
import { z } from "zod";
import { instantSchema } from "./common.js";
import { auditEventSchema } from "./admin.js";
import { scopeSchema } from "./permissions.js";

const count = z.number().int().min(0);

/** Employees in the caller's employees.view scope, by account status (USER_STATUSES). */
export const dashboardHeadcountSchema = z
  .strictObject({
    total: count,
    active: count,
    invited: count,
    suspended: count,
    deactivated: count,
  })
  .refine((h) => h.total === h.active + h.invited + h.suspended + h.deactivated, {
    error: "total must equal the sum of the status counts",
    path: ["total"],
  });
export type DashboardHeadcount = z.infer<typeof dashboardHeadcountSchema>;

/**
 * Invited employees (status INVITED) in the same scope, by the state of their latest invitation
 * (the rules of GET /employees/:id/activation):
 *   pending  the invitation is unused, not revoked and not expired: the link still works;
 *   expired  the invitation is unused and past its expiry: an admin must reissue it.
 * Reissuing revokes the previous invitation and issues a new one, so an INVITED employee normally has
 * exactly one of these; the sum can therefore never exceed headcount.invited.
 */
export const dashboardInvitationsSchema = z.strictObject({
  pending: count,
  expired: count,
});
export type DashboardInvitations = z.infer<typeof dashboardInvitationsSchema>;

export const dashboardTeamSchema = z
  .strictObject({
    /** The caller's own employees.view scope that bounded these counts (for labelling only). */
    scope: scopeSchema,
    headcount: dashboardHeadcountSchema,
    invitations: dashboardInvitationsSchema,
  })
  .refine((t) => t.invitations.pending + t.invitations.expired <= t.headcount.invited, {
    error: "invitation counts cannot exceed invited employees",
    path: ["invitations"],
  });
export type DashboardTeam = z.infer<typeof dashboardTeamSchema>;

/**
 * One recent audit event: a subset of auditEventSchema (GET /audit-logs). Deliberately excludes
 * `before` / `after` (change payloads), `reason` (free text) and `requestId`; the owner opens the full
 * event in the audit log (GET /audit-logs/:id).
 */
export const dashboardActivityItemSchema = auditEventSchema.pick({
  id: true,
  at: true,
  action: true,
  category: true,
  module: true,
  actorName: true,
  entityType: true,
  entityId: true,
});
export type DashboardActivityItem = z.infer<typeof dashboardActivityItemSchema>;

/** Newest first. At most this many events. */
export const DASHBOARD_ACTIVITY_LIMIT = 10;

export const dashboardRecentActivitySchema = z.strictObject({
  items: z.array(dashboardActivityItemSchema).max(DASHBOARD_ACTIVITY_LIMIT),
});

export const dashboardSummarySchema = z.strictObject({
  /** When the server computed the figures. */
  generatedAt: instantSchema,
  team: dashboardTeamSchema.optional(),
  recentActivity: dashboardRecentActivitySchema.optional(),
});
export type DashboardSummary = z.infer<typeof dashboardSummarySchema>;
