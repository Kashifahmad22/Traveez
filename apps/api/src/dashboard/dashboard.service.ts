import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import {
  DASHBOARD_ACTIVITY_LIMIT,
  type DashboardActivityItem,
  type DashboardSummary,
  type DashboardTeam,
  dashboardSummarySchema,
} from "@ghar/contracts";
import { can, type Principal, scopeOf } from "../access/access-core";
import { employeeScopeWhere } from "../access/employee-scope";
import { AuditLogsService } from "../audit-logs/audit-logs.service";
import { PrismaService } from "../db/prisma.service";
import { LATEST_INVITATION_FIRST, invitationState } from "../employees/invitation-state";
import type { Prisma } from "../generated/prisma/client";

/**
 * GET /dashboard/summary (BE-006, contract D-059). The route guard requires dashboard.view. Each
 * section then follows the permission of the data it shows, and a section the caller may not see is
 * left out of the response (never null, never zero-filled):
 *   team            employees.view; every count is limited by employeeScopeWhere(), the same record
 *                   scope as GET /employees, inside the database query (nothing is filtered later);
 *   recentActivity  owner only (D-046), through the audit-log service used by GET /audit-logs.
 */
@Injectable()
export class DashboardService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditLogsService) private readonly audit: AuditLogsService,
  ) {}

  async summary(p: Principal): Promise<DashboardSummary> {
    const now = new Date();
    const [team, recentActivity] = await Promise.all([
      can(p, "employees.view") ? this.team(p, now) : undefined,
      p.isOwner ? this.recentActivity(p) : undefined,
    ]);
    return dashboardSummarySchema.parse({
      generatedAt: now.toISOString(),
      ...(team ? { team } : {}),
      ...(recentActivity ? { recentActivity } : {}),
    });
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
