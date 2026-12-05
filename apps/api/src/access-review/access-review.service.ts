/**
 * Access review (owner-only, D-046): the EFFECTIVE access of an employee as the guard sees it,
 * not template defaults: grants, scopes, sensitive keys, memberships, active assignments, 2FA status,
 * live sessions, last review and permission-change history.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  AUDIT_ACTIONS,
  type AuditAction,
  accessReviewSchema,
  employeeDetailSchema,
} from "@ghar/contracts";
import { requiresSecondFactor } from "../access/principal.service";
import type { Principal } from "../access/access-core";
import { AuditService } from "../audit/audit.service";
import { PrismaService } from "../db/prisma.service";
import { EmployeesService, type Meta } from "../employees/employees.service";
import { AssignmentsService } from "../assignments/assignments.service";

@Injectable()
export class AccessReviewService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(EmployeesService) private readonly employees: EmployeesService,
    @Inject(AssignmentsService) private readonly assignments: AssignmentsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async review(actor: Principal, employeeId: string) {
    const e = await this.prisma.employee.findFirst({
      where: { id: employeeId, organizationId: actor.organizationId },
      include: {
        user: {
          select: {
            email: true,
            status: true,
            phoneE164: true,
            lastLoginAt: true,
            ownedOrganization: { select: { id: true } },
          },
        },
        primaryDepartment: { select: { id: true, name: true } },
        memberships: {
          include: { department: { select: { name: true } } },
          orderBy: { isPrimary: "desc" },
        },
      },
    });
    if (!e) throw new NotFoundException();
    const isOwner = e.user.ownedOrganization?.id === e.organizationId;
    const access = await this.employees.readAccess(e.id, isOwner);
    const totp = await this.prisma.totpCredential.findUnique({
      where: { userId: e.userId },
      select: { enabledAt: true },
    });
    const sessions = await this.prisma.session.count({
      where: { userId: e.userId, revokedAt: null, expiresAt: { gt: new Date() } },
    });
    const lastReview = await this.prisma.auditLog.findFirst({
      where: {
        organizationId: e.organizationId,
        action: "ACCESS_REVIEWED",
        entityType: "Employee",
        entityId: e.id,
      },
      orderBy: { at: "desc" },
    });
    const history = await this.prisma.auditLog.findMany({
      where: {
        organizationId: e.organizationId,
        entityType: "Employee",
        entityId: e.id,
        action: {
          in: [
            "PERMISSIONS_CHANGED",
            "DEPARTMENT_MEMBERSHIP_CHANGED",
            "EMPLOYEE_DEACTIVATED",
            "EMPLOYEE_REACTIVATED",
          ],
        },
      },
      orderBy: { at: "desc" },
      take: 50,
    });
    const actorNames = new Map(
      (
        await this.prisma.employee.findMany({
          where: {
            userId: { in: history.map((h) => h.actorUserId).filter((x): x is string => !!x) },
          },
          select: { userId: true, name: true },
        })
      ).map((x) => [x.userId, x.name]),
    );
    const principalShape: Principal = {
      ...actor,
      isOwner,
      grants: new Map(access.grants.map((g) => [`${g.module}.${g.action}` as never, g.scope])),
      sensitive: new Set(access.sensitive),
    };
    return accessReviewSchema.parse({
      employee: employeeDetailSchema.parse({
        id: e.id,
        userId: e.userId,
        name: e.name,
        email: e.user.email,
        designation: e.designation,
        employeeCode: e.employeeCode,
        status: e.user.status,
        isOwner,
        primaryDepartment: e.primaryDepartment,
        lastLoginAt: e.user.lastLoginAt?.toISOString() ?? null,
        createdAt: e.createdAt.toISOString(),
        phoneE164: e.user.phoneE164,
        managerId: e.managerId,
        joinDate: e.joinDate ? e.joinDate.toISOString().slice(0, 10) : null,
        templateAppliedId: e.templateAppliedId,
        departments: e.memberships.map((m) => ({
          departmentId: m.departmentId,
          departmentName: m.department.name,
          isPrimary: m.isPrimary,
        })),
      }),
      effective: {
        isOwner,
        grants: access.grants,
        sensitive: access.sensitive,
        maxDiscountBps: access.maxDiscountBps,
        permissionsVersion: access.permissionsVersion,
        secondFactorRequired: requiresSecondFactor(principalShape),
        totpEnabled: totp?.enabledAt != null,
        activeSessions: sessions,
      },
      assignments: await this.assignments.forEmployee(actor, e.id, { includeEnded: false }),
      lastReview: lastReview
        ? {
            at: lastReview.at.toISOString(),
            reviewerUserId: lastReview.actorUserId,
            notes: lastReview.reason,
          }
        : null,
      permissionHistory: history.map((h) => ({
        id: h.id,
        at: h.at.toISOString(),
        action: h.action,
        category: (AUDIT_ACTIONS[h.action as AuditAction]?.category ?? "system") as "system",
        module: (AUDIT_ACTIONS[h.action as AuditAction]?.module ?? null) as null,
        actorUserId: h.actorUserId,
        actorName: h.actorUserId ? (actorNames.get(h.actorUserId) ?? null) : null,
        entityType: h.entityType,
        entityId: h.entityId,
        before: h.before,
        after: h.after,
        reason: h.reason,
        requestId: h.requestId,
      })),
    });
  }

  /** Records that the owner reviewed this employee's access (append-only audit event). */
  async markReviewed(actor: Principal, employeeId: string, notes: string | undefined, meta: Meta) {
    const e = await this.prisma.employee.findFirst({
      where: { id: employeeId, organizationId: actor.organizationId },
    });
    if (!e) throw new NotFoundException();
    const access = await this.employees.readAccess(e.id, false);
    await this.prisma.$transaction((tx) =>
      this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        actorIp: meta.ip,
        action: "ACCESS_REVIEWED",
        entityType: "Employee",
        entityId: e.id,
        after: {
          permissionsVersion: access.permissionsVersion,
          grants: access.grants.length,
          sensitive: access.sensitive,
        },
        reason: notes,
        requestId: meta.requestId,
      }),
    );
    return { ok: true as const };
  }
}
