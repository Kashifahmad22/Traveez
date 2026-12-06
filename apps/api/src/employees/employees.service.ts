import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  type EmployeeAccessConfig,
  type PermissionGrant,
  type PermissionKey,
  type SensitivePermission,
  diffAccess,
  employeeAccessConfigSchema,
  isEmptyChange,
} from "@ghar/contracts";
import { type Principal, scopeOf, validateAccessChange } from "../access/access-core";
import { canAccessEmployee } from "../access/employee-scope";
import { InvalidInputException, VersionConflictException } from "../access/exceptions";
import { requiresSecondFactor } from "../access/principal.service";
import { AuditService } from "../audit/audit.service";
import { SessionService } from "../auth/session.service";
import { ENV } from "../config/env.token";
import type { Env } from "../config/env";
import { PrismaService, type Tx } from "../db/prisma.service";
import type {
  PermissionAction,
  PermissionModule,
  RecordScope,
  SensitivePermission as DbSensitive,
} from "../generated/prisma/client";
import { generateToken, hashToken } from "../security/tokens";

const ACTIVATION_TTL_MS = 72 * 3600_000;

export interface Meta {
  ip?: string | undefined;
  requestId?: string | undefined;
}

@Injectable()
export class EmployeesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * Loads a target employee and applies record scope for `key`. Out of scope (or another
   * organisation, or non-existent) all produce the same NotFoundException (consistent 404).
   */
  async loadScoped(p: Principal, key: PermissionKey, employeeId: string) {
    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, organizationId: p.organizationId },
      include: {
        user: {
          select: {
            id: true,
            status: true,
            permissionsVersion: true,
            ownedOrganization: { select: { id: true } },
          },
        },
      },
    });
    if (!emp) throw new NotFoundException();
    const visible = canAccessEmployee(p, key, emp);
    if (!visible) throw new NotFoundException();
    return { ...emp, isOwner: emp.user.ownedOrganization?.id === emp.organizationId };
  }

  // ---- Invite ---------------------------------------------------------------

  async invite(
    actor: Principal,
    input: {
      name: string;
      email: string;
      phoneE164?: string | undefined;
      designation?: string | undefined;
      primaryDepartmentId: string;
    },
    meta: Meta,
  ) {
    const dept = await this.prisma.department.findFirst({
      where: {
        id: input.primaryDepartmentId,
        organizationId: actor.organizationId,
        archivedAt: null,
      },
    });
    if (!dept) {
      throw new InvalidInputException([
        { path: "primaryDepartmentId", code: "invalid_department", message: "Unknown department" },
      ]);
    }
    // A delegated admin without org-wide employees.create may only hire into their own departments,
    // otherwise they could create employees they can never see or manage (D-050).
    if (scopeOf(actor, "employees.create") !== "all" && !actor.departmentIds.includes(dept.id)) {
      throw new InvalidInputException([
        {
          path: "primaryDepartmentId",
          code: "department_out_of_scope",
          message: "You can only invite employees into your own departments",
        },
      ]);
    }
    const existing = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (existing) {
      throw new InvalidInputException([
        { path: "email", code: "email_taken", message: "This email is already registered" },
      ]);
    }
    const token = generateToken();
    const expiresAt = new Date(Date.now() + ACTIVATION_TTL_MS);
    const created = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          organizationId: actor.organizationId,
          email: input.email,
          status: "INVITED",
          ...(input.phoneE164 ? { phoneE164: input.phoneE164 } : {}),
        },
      });
      const employee = await tx.employee.create({
        data: {
          organizationId: actor.organizationId,
          userId: user.id,
          name: input.name,
          primaryDepartmentId: dept.id,
          ...(input.designation ? { designation: input.designation } : {}),
        },
      });
      await tx.departmentMembership.create({
        data: {
          organizationId: actor.organizationId,
          employeeId: employee.id,
          departmentId: dept.id,
          isPrimary: true,
        },
      });
      await tx.userInvitation.create({
        data: {
          organizationId: actor.organizationId,
          userId: user.id,
          tokenHash: hashToken(token),
          expiresAt,
          createdById: actor.userId,
        },
      });
      // Deny by default: no permission rows are created. The admin grants access explicitly.
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        actorIp: meta.ip,
        action: "EMPLOYEE_INVITED",
        entityType: "Employee",
        entityId: employee.id,
        after: { email: input.email, name: input.name, primaryDepartmentId: dept.id },
        requestId: meta.requestId,
      });
      return { user, employee };
    });
    // Token in the URL fragment: never sent to servers in requests or Referer headers.
    const activationUrl = `${this.env.APP_ORIGIN.replace(/\/$/, "")}/activate#token=${token}`;
    return {
      employeeId: created.employee.id,
      userId: created.user.id,
      activationUrl,
      activationExpiresAt: expiresAt.toISOString(),
    };
  }

  // ---- Deactivate -----------------------------------------------------------

  async deactivate(
    actor: Principal,
    employeeId: string,
    reason: string,
    meta: Meta,
  ): Promise<void> {
    const emp = await this.loadScoped(actor, "employees.edit", employeeId);
    if (emp.isOwner) throw new ForbiddenException();
    if (emp.id === actor.employeeId) throw new ForbiddenException();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: emp.userId },
        data: { status: "DEACTIVATED", permissionsVersion: { increment: 1 } },
      });
      const revoked = await this.sessions.revokeAllForUser(emp.userId, "deactivated", tx);
      await tx.userInvitation.updateMany({
        where: { userId: emp.userId, usedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        actorIp: meta.ip,
        action: "EMPLOYEE_DEACTIVATED",
        entityType: "Employee",
        entityId: emp.id,
        before: { status: emp.user.status },
        after: { status: "DEACTIVATED", sessionsRevoked: revoked },
        reason,
        requestId: meta.requestId,
      });
    });
  }

  // ---- Reactivate / re-issue invitation ----------------------------------------

  /** Issues a fresh single-use activation link, revoking any unused one. Caller provides the transaction. */
  private async issueInvitation(
    tx: Tx,
    organizationId: string,
    userId: string,
    createdById: string,
  ) {
    await tx.userInvitation.updateMany({
      where: { userId, usedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const token = generateToken();
    const expiresAt = new Date(Date.now() + ACTIVATION_TTL_MS);
    await tx.userInvitation.create({
      data: { organizationId, userId, tokenHash: hashToken(token), expiresAt, createdById },
    });
    return {
      activationUrl: `${this.env.APP_ORIGIN.replace(/\/$/, "")}/activate#token=${token}`,
      activationExpiresAt: expiresAt.toISOString(),
    };
  }

  /**
   * DEACTIVATED → ACTIVE when the employee already has a password (they log in again; no sessions
   * survived deactivation), otherwise → INVITED with a fresh activation link. Grants are untouched:
   * whatever access they had is restored exactly (visible in the access review).
   */
  async reactivate(actor: Principal, employeeId: string, reason: string, meta: Meta) {
    const emp = await this.loadScoped(actor, "employees.edit", employeeId);
    if (emp.isOwner || emp.id === actor.employeeId) throw new ForbiddenException();
    if (emp.user.status !== "DEACTIVATED") {
      throw new InvalidInputException([
        { path: "", code: "not_deactivated", message: "Employee is not deactivated" },
      ]);
    }
    // Reactivation restores the target's stored access. A delegated admin may only do that when every
    // grant, sensitive key and discount limit being restored is within their own authority (D-050).
    const restored = await this.readAccess(emp.id, emp.isOwner);
    const violations = validateAccessChange({
      actor,
      target: { employeeId: emp.id, isOwner: emp.isOwner },
      before: { grants: [], sensitive: [], maxDiscountBps: 0 },
      after: restored,
    });
    if (violations.length > 0) throw new ForbiddenException();
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: emp.userId },
      select: { passwordHash: true },
    });
    const next = user.passwordHash ? "ACTIVE" : "INVITED";
    return this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: emp.userId },
        data: { status: next, permissionsVersion: { increment: 1 } },
      });
      const link =
        next === "INVITED"
          ? await this.issueInvitation(tx, emp.organizationId, emp.userId, actor.userId)
          : undefined;
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        actorIp: meta.ip,
        action: "EMPLOYEE_REACTIVATED",
        entityType: "Employee",
        entityId: emp.id,
        before: { status: "DEACTIVATED" },
        after: { status: next },
        reason,
        requestId: meta.requestId,
      });
      return { status: next as "ACTIVE" | "INVITED", ...(link ?? {}) };
    });
  }

  /** New activation link for an employee who has not activated yet (old link revoked). */
  async reissueInvitation(actor: Principal, employeeId: string, meta: Meta) {
    const emp = await this.loadScoped(actor, "employees.create", employeeId);
    if (emp.user.status !== "INVITED") {
      throw new InvalidInputException([
        { path: "", code: "not_invited", message: "Employee has already activated" },
      ]);
    }
    return this.prisma.$transaction(async (tx) => {
      const link = await this.issueInvitation(tx, emp.organizationId, emp.userId, actor.userId);
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        actorIp: meta.ip,
        action: "EMPLOYEE_INVITATION_REISSUED",
        entityType: "Employee",
        entityId: emp.id,
        requestId: meta.requestId,
      });
      return { employeeId: emp.id, userId: emp.userId, ...link };
    });
  }

  // ---- Access configuration -------------------------------------------------

  async getAccess(actor: Principal, employeeId: string): Promise<EmployeeAccessConfig> {
    const emp = await this.loadScoped(actor, "employees.view", employeeId);
    return this.readAccess(emp.id, emp.isOwner);
  }

  async readAccess(employeeId: string, isOwner: boolean): Promise<EmployeeAccessConfig> {
    const e = await this.prisma.employee.findUniqueOrThrow({
      where: { id: employeeId },
      include: {
        permissions: { orderBy: [{ module: "asc" }, { action: "asc" }] },
        sensitivePermissions: { orderBy: { permission: "asc" } },
        user: { select: { permissionsVersion: true } },
      },
    });
    const lastChange = await this.prisma.auditLog.findFirst({
      where: {
        organizationId: e.organizationId,
        entityType: "Employee",
        entityId: e.id,
        action: "PERMISSIONS_CHANGED",
      },
      orderBy: { at: "desc" },
      select: { actorUserId: true },
    });
    return employeeAccessConfigSchema.parse({
      employeeId: e.id,
      isOwner,
      grants: e.permissions.map((g) => ({ module: g.module, action: g.action, scope: g.scope })),
      sensitive: e.sensitivePermissions.map((s) => `sensitive.${s.permission}`),
      maxDiscountBps: e.maxDiscountBps,
      templateAppliedId: e.templateAppliedId,
      permissionsVersion: e.user.permissionsVersion,
      updatedAt: e.updatedAt.toISOString(),
      updatedById: lastChange?.actorUserId ?? null,
    });
  }

  /**
   * Full replacement of an employee's access (D-020). Checks: scope on the target, optimistic
   * version, delegation guard. Grants, version bump and audit row commit in one transaction.
   * If the change makes a second factor mandatory, the target's sessions are revoked so the next
   * login enforces TOTP.
   */
  async updateAccess(
    actor: Principal,
    employeeId: string,
    input: {
      grants: PermissionGrant[];
      sensitive: SensitivePermission[];
      maxDiscountBps: number;
      expectedPermissionsVersion: number;
      reason: string;
    },
    meta: Meta,
  ): Promise<EmployeeAccessConfig> {
    const emp = await this.loadScoped(actor, "employees.edit", employeeId);
    return this.applyAccessChange(actor, emp, { ...input, source: "explicit" }, meta);
  }

  /**
   * THE single code path for every access change (explicit edit, template apply/re-apply, copy):
   * optimistic version, delegation guard, transactional replace + version bump + audit, and session
   * revocation when a second factor becomes mandatory. `expectedPermissionsVersion: null` means
   * "current version" (used by bulk re-apply, which re-reads each employee inside this call).
   */
  async applyAccessChange(
    actor: Principal,
    emp: { id: string; userId: string; organizationId: string; isOwner: boolean },
    input: {
      grants: PermissionGrant[];
      sensitive: SensitivePermission[];
      maxDiscountBps: number;
      expectedPermissionsVersion: number | null;
      reason: string;
      source: "explicit" | "template" | "copy";
      templateAppliedId?: string | null;
      sourceRef?: string;
    },
    meta: Meta,
  ): Promise<EmployeeAccessConfig> {
    const before = await this.readAccess(emp.id, emp.isOwner);
    const expected = input.expectedPermissionsVersion ?? before.permissionsVersion;
    if (before.permissionsVersion !== expected) {
      throw new VersionConflictException(String(before.permissionsVersion));
    }
    const after = {
      grants: input.grants,
      sensitive: input.sensitive,
      maxDiscountBps: input.maxDiscountBps,
    };
    const violations = validateAccessChange({
      actor,
      target: { employeeId: emp.id, isOwner: emp.isOwner },
      before,
      after,
    });
    if (violations.length > 0) throw new ForbiddenException();
    const change = diffAccess(before, after);
    if (isEmptyChange(change)) {
      // A no-op writes nothing: no version bump, no audit row. Only recording a DIFFERENT template
      // as the access source counts as a change (ORC-004 found re-apply auditing no-ops).
      if (input.templateAppliedId === undefined) return before;
      const current = await this.prisma.employee.findUniqueOrThrow({
        where: { id: emp.id },
        select: { templateAppliedId: true },
      });
      if (current.templateAppliedId === input.templateAppliedId) return before;
    }

    const needed2faBefore = requiresSecondFactor(toPrincipalShape(before));
    const needs2faAfter = requiresSecondFactor(toPrincipalShape(after));

    await this.prisma.$transaction(async (tx) => {
      // Optimistic lock at the database: only succeeds if nobody changed access since we read it.
      const bumped = await tx.user.updateMany({
        where: { id: emp.userId, permissionsVersion: expected },
        data: { permissionsVersion: { increment: 1 } },
      });
      if (bumped.count !== 1)
        throw new VersionConflictException(String(before.permissionsVersion + 1));
      await tx.employeePermission.deleteMany({
        where: { employeeId: emp.id, organizationId: emp.organizationId },
      });
      if (input.grants.length > 0) {
        await tx.employeePermission.createMany({
          data: input.grants.map((g) => ({
            organizationId: emp.organizationId,
            employeeId: emp.id,
            module: g.module as PermissionModule,
            action: g.action as PermissionAction,
            scope: g.scope as RecordScope,
          })),
        });
      }
      await tx.employeeSensitivePermission.deleteMany({
        where: { employeeId: emp.id, organizationId: emp.organizationId },
      });
      if (input.sensitive.length > 0) {
        await tx.employeeSensitivePermission.createMany({
          data: input.sensitive.map((s) => ({
            organizationId: emp.organizationId,
            employeeId: emp.id,
            permission: s.replace("sensitive.", "") as DbSensitive,
          })),
        });
      }
      await tx.employee.update({
        where: { id: emp.id },
        data: {
          maxDiscountBps: input.maxDiscountBps,
          ...(input.templateAppliedId !== undefined
            ? { templateAppliedId: input.templateAppliedId }
            : {}),
        },
      });
      let revoked = 0;
      if (!needed2faBefore && needs2faAfter) {
        revoked = await this.sessions.revokeAllForUser(
          emp.userId,
          "second_factor_now_required",
          tx,
        );
      }
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        actorIp: meta.ip,
        action: "PERMISSIONS_CHANGED",
        entityType: "Employee",
        entityId: emp.id,
        before: {
          grants: before.grants,
          sensitive: before.sensitive,
          maxDiscountBps: before.maxDiscountBps,
        },
        after: {
          grants: input.grants,
          sensitive: input.sensitive,
          maxDiscountBps: input.maxDiscountBps,
          change,
          sessionsRevoked: revoked,
          source: input.source,
          ...(input.sourceRef ? { sourceRef: input.sourceRef } : {}),
          ...(input.templateAppliedId !== undefined
            ? { templateAppliedId: input.templateAppliedId }
            : {}),
        },
        reason: input.reason,
        requestId: meta.requestId,
      });
    });
    return this.readAccess(emp.id, emp.isOwner);
  }
}

/** Minimal principal shape for the second-factor rule. */
function toPrincipalShape(a: {
  grants: readonly PermissionGrant[];
  sensitive: readonly SensitivePermission[];
}): Principal {
  return {
    userId: "",
    employeeId: "",
    organizationId: "",
    isOwner: false,
    departmentIds: [],
    grants: new Map(a.grants.map((g) => [`${g.module}.${g.action}` as PermissionKey, g.scope])),
    sensitive: new Set(a.sensitive),
    maxDiscountBps: 0,
    permissionsVersion: 0,
  };
}
