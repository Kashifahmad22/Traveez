import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import {
  DASHBOARD_ACTIVITY_LIMIT,
  ENQUIRY_STAGES,
  type DashboardActivityItem,
  type DashboardCrm,
  type DashboardSummary,
  type DashboardTeam,
  dashboardSummarySchema,
} from "@ghar/contracts";
import { can, type Principal, scopeOf } from "../access/access-core";
import { employeeScopeWhere } from "../access/employee-scope";
import { AuditLogsService } from "../audit-logs/audit-logs.service";
import { PrismaService } from "../db/prisma.service";
import { EnquiryAccessService } from "../enquiries/enquiry-access.service";
import { LATEST_INVITATION_FIRST, invitationState } from "../employees/invitation-state";
import type { Prisma } from "../generated/prisma/client";
import { taskVisibilityWhere } from "../tasks/task-access";
import { dueWhere, istDateOf, istDayStart } from "../tasks/task-due";

/**
 * GET /dashboard/summary (BE-006, contract D-059). The route guard requires dashboard.view. Each
 * section then follows the permission of the data it shows, and a section the caller may not see is
 * left out of the response (never null, never zero-filled):
 *   team            employees.view; every count is limited by employeeScopeWhere(), the same record
 *                   scope as GET /employees, inside the database query (nothing is filtered later);
 *   recentActivity  owner only (D-046), through the audit-log service used by GET /audit-logs.
 *   crm             CRM-6 (D-083): enquiries (enquiries.view) by stage and created this IST month, and the
 *                   caller's own follow-ups due today / overdue (followups.view). Each count runs through
 *                   the same scoped where as the list it equals (AC-21), so it is never wider than the list.
 */
@Injectable()
export class DashboardService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditLogsService) private readonly audit: AuditLogsService,
    @Inject(EnquiryAccessService) private readonly enquiries: EnquiryAccessService,
  ) {}

  async summary(p: Principal): Promise<DashboardSummary> {
    const now = new Date();
    const [team, recentActivity, crm] = await Promise.all([
      can(p, "employees.view") ? this.team(p, now) : undefined,
      p.isOwner ? this.recentActivity(p) : undefined,
      this.crm(p, now),
    ]);
    return dashboardSummarySchema.parse({
      generatedAt: now.toISOString(),
      ...(team ? { team } : {}),
      ...(recentActivity ? { recentActivity } : {}),
      ...(crm ? { crm } : {}),
    });
  }

  /** CRM-6 section: absent when the caller holds neither enquiries.view nor followups.view. */
  private async crm(p: Principal, now: Date): Promise<DashboardCrm | undefined> {
    const enquiries = can(p, "enquiries.view") ? await this.crmEnquiries(p, now) : undefined;
    const followUps = can(p, "followups.view") ? await this.crmFollowUps(p, now) : undefined;
    if (!enquiries && !followUps) return undefined;
    return {
      ...(enquiries ? { enquiries } : {}),
      ...(followUps ? { followUps } : {}),
    };
  }

  /**
   * Non-archived enquiries in the caller's enquiries.view scope: the list filters `stage` and
   * `createdFrom` (the month start) of GET /enquiries, counted with the same scoped where.
   */
  private async crmEnquiries(p: Principal, now: Date): Promise<DashboardCrm["enquiries"]> {
    const scope = scopeOf(p, "enquiries.view");
    // can() passed, so a scope exists; this narrows the type without a non-null assertion.
    if (scope === undefined) throw new Error("enquiries.view scope missing after can()");
    const monthStart = `${istDateOf(now).slice(0, 7)}-01`;
    const live: Prisma.EnquiryWhereInput = {
      AND: [await this.enquiries.listWhere(p, "enquiries.view"), { archivedAt: null }],
    };
    const [leads, active, createdThisMonth] = await Promise.all([
      this.prisma.enquiry.count({
        where: { AND: [live, { status: { in: [...ENQUIRY_STAGES.lead] } }] },
      }),
      this.prisma.enquiry.count({
        where: { AND: [live, { status: { in: [...ENQUIRY_STAGES.active] } }] },
      }),
      this.prisma.enquiry.count({
        where: { AND: [live, { createdAt: { gte: istDayStart(monthStart) } }] },
      }),
    ]);
    return { scope, leads, active, createdThisMonth, monthStart };
  }

  /** The caller's own OPEN tasks due today or overdue (IST), as GET /tasks?view=assigned&due=… counts them. */
  private async crmFollowUps(p: Principal, now: Date): Promise<DashboardCrm["followUps"]> {
    const today = istDateOf(now);
    const mine: Prisma.TaskWhereInput = {
      AND: [taskVisibilityWhere(p), { assigneeId: p.employeeId }, { status: "OPEN" }],
    };
    const [dueToday, overdue] = await Promise.all([
      this.prisma.task.count({ where: { AND: [mine, dueWhere("today", today)] } }),
      this.prisma.task.count({ where: { AND: [mine, dueWhere("overdue", today)] } }),
    ]);
    return { dueToday, overdue };
  }

  private async team(p: Principal, now: Date): Promise<DashboardTeam> {
    const scope = scopeOf(p, "employees.view");
    // can() passed, so a scope exists; this narrows the type without a non-null assertion.
    if (scope === undefined) throw new Error("employees.view scope missing after can()");
    const inScope = employeeScopeWhere(p, "employees.view") as Prisma.EmployeeWhereInput;

    const [byStatus, invited] = await Promise.all([
      // One aggregate: users of this organisation whose employee record is inside the scope.
      this.prisma.user.groupBy({
        by: ["status"],
        where: { organizationId: p.organizationId, employee: { is: inScope } },
        _count: { _all: true },
      }),
      // Latest invitation of each INVITED employee in scope (one row each), classified with the same
      // rule as the activation card. Earlier invitations, revoked on reissue, are never read.
      this.prisma.employee.findMany({
        where: { AND: [inScope, { user: { status: "INVITED" } }] },
        select: {
          user: {
            select: {
              invitations: {
                where: { organizationId: p.organizationId },
                orderBy: [...LATEST_INVITATION_FIRST],
                take: 1,
                select: { usedAt: true, revokedAt: true, expiresAt: true },
              },
            },
          },
        },
      }),
    ]);

    const counts = { ACTIVE: 0, INVITED: 0, SUSPENDED: 0, DEACTIVATED: 0 };
    for (const row of byStatus) counts[row.status] = row._count._all;

    let pending = 0;
    let expired = 0;
    for (const e of invited) {
      const latest = e.user.invitations[0];
      if (!latest) continue;
      const state = invitationState(latest, now);
      if (state === "PENDING") pending += 1;
      else if (state === "EXPIRED") expired += 1;
    }

    return {
      scope,
      headcount: {
        total: counts.ACTIVE + counts.INVITED + counts.SUSPENDED + counts.DEACTIVATED,
        active: counts.ACTIVE,
        invited: counts.INVITED,
        suspended: counts.SUSPENDED,
        deactivated: counts.DEACTIVATED,
      },
      invitations: { pending, expired },
    };
  }

  private async recentActivity(p: Principal): Promise<{ items: DashboardActivityItem[] }> {
    // AuditLogsService.list has no owner check of its own: GET /audit-logs relies on @OwnerOnly().
    // summary() only calls this for the owner; this second check keeps the method safe if it is ever
    // called from somewhere else (D-046).
    if (!p.isOwner) throw new ForbiddenException();
    const page = await this.audit.list(p, { limit: DASHBOARD_ACTIVITY_LIMIT });
    // Copy only the contract's fields: before/after, reason and requestId never leave this method.
    return {
      items: page.items.map((e) => ({
        id: e.id,
        at: e.at,
        action: e.action,
        category: e.category,
        module: e.module,
        actorName: e.actorName,
        entityType: e.entityType,
        entityId: e.entityId,
      })),
    };
  }
}
