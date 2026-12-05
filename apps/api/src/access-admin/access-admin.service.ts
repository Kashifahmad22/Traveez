/**
 * Permission administration (BE-005, orchestrator-owned): templates, apply/re-apply, copy-from,
 * preview, department memberships. Every access change goes through
 * EmployeesService.applyAccessChange (version check, delegation guard, transaction, audit).
 */
import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  type PermissionGrant,
  type PermissionKey,
  type SensitivePermission,
  diffAccess,
  permissionTemplateDetailSchema,
  scopeRank,
} from "@ghar/contracts";
import { type Principal, scopeOf, validateAccessChange } from "../access/access-core";
import { employeeScopeWhere } from "../access/employee-scope";
import { InvalidInputException } from "../access/exceptions";
import { requiresSecondFactor } from "../access/principal.service";
import { AuditService } from "../audit/audit.service";
import { PrismaService } from "../db/prisma.service";
import { EmployeesService, type Meta } from "../employees/employees.service";
import type {
  PermissionAction,
  PermissionModule,
  Prisma,
  RecordScope,
  SensitivePermission as DbSensitive,
} from "../generated/prisma/client";

export interface AccessSnapshot {
  grants: PermissionGrant[];
  sensitive: SensitivePermission[];
  maxDiscountBps: number;
}
export type ApplyMode = "merge" | "replace";

const key = (g: { module: string; action: string }) => `${g.module}.${g.action}`;

/**
 * merge: template grants win for the template's own keys; every other current grant is KEPT;
 * sensitive keys are the union; the discount limit becomes the template's.
 * replace: exactly the template.
 */
export function composeTemplate(
  current: AccessSnapshot,
  template: AccessSnapshot,
  mode: ApplyMode,
): AccessSnapshot {
  if (mode === "replace")
    return {
      grants: [...template.grants],
      sensitive: [...template.sensitive],
      maxDiscountBps: template.maxDiscountBps,
    };
  const tKeys = new Set(template.grants.map(key));
  return {
    grants: [...current.grants.filter((g) => !tKeys.has(key(g))), ...template.grants],
    sensitive: [...new Set([...current.sensitive, ...template.sensitive])],
    maxDiscountBps: template.maxDiscountBps,
  };
}

function toPrincipalShape(a: AccessSnapshot): Principal {
  return {
    userId: "",
    employeeId: "",
    organizationId: "",
    isOwner: false,
    departmentIds: [],
    grants: new Map(a.grants.map((g) => [key(g) as PermissionKey, g.scope])),
    sensitive: new Set(a.sensitive),
    maxDiscountBps: 0,
    permissionsVersion: 0,
  };
}

@Injectable()
export class AccessAdminService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(EmployeesService) private readonly employees: EmployeesService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  // ---- Templates -------------------------------------------------------------

  private async loadTemplate(organizationId: string, templateId: string) {
    const t = await this.prisma.permissionTemplate.findFirst({
      where: { id: templateId, organizationId },
      include: { items: true, sensitive: true, _count: { select: { employees: true } } },
    });
    if (!t) throw new NotFoundException();
    return t;
  }

  private templateSnapshot(
    t: Awaited<ReturnType<AccessAdminService["loadTemplate"]>>,
  ): AccessSnapshot {
    return {
      grants: t.items.map(
        (i) => ({ module: i.module, action: i.action, scope: i.scope }) as PermissionGrant,
      ),
      sensitive: t.sensitive.map((s) => `sensitive.${s.permission}` as SensitivePermission),
      maxDiscountBps: t.maxDiscountBps,
    };
  }

  async listTemplates(actor: Principal) {
    const ts = await this.prisma.permissionTemplate.findMany({
      where: { organizationId: actor.organizationId },
      include: { items: true, sensitive: true, _count: { select: { employees: true } } },
      orderBy: { name: "asc" },
    });
    return ts.map((t) => this.templateDetail(t));
  }

  async getTemplate(actor: Principal, id: string) {
    return this.templateDetail(await this.loadTemplate(actor.organizationId, id));
  }

  private templateDetail(t: Awaited<ReturnType<AccessAdminService["loadTemplate"]>>) {
    return permissionTemplateDetailSchema.parse({
      id: t.id,
      name: t.name,
      description: t.description,
      isSystem: t.isSystem,
      ...this.templateSnapshot(t),
      appliedToEmployees: t._count.employees,
      updatedAt: t.updatedAt.toISOString(),
    });
  }

  /** Owner-only (D-046). Creating/editing a template grants nothing until it is applied. */
  async upsertTemplate(
    actor: Principal,
    id: string | null,
    input: AccessSnapshot & { name: string; description: string; reason: string },
    meta: Meta,
  ) {
    const dup = await this.prisma.permissionTemplate.findFirst({
      where: {
        organizationId: actor.organizationId,
        name: input.name,
        ...(id ? { NOT: { id } } : {}),
      },
    });
    if (dup)
      throw new InvalidInputException([
        { path: "name", code: "duplicate", message: "A template with this name exists" },
      ]);
    const before = id
      ? this.templateSnapshot(await this.loadTemplate(actor.organizationId, id))
      : null;
    const saved = await this.prisma.$transaction(async (tx) => {
      const data = {
        name: input.name,
        description: input.description,
        maxDiscountBps: input.maxDiscountBps,
      };
      const t = id
        ? await tx.permissionTemplate.update({ where: { id }, data })
        : await tx.permissionTemplate.create({
            data: { ...data, organizationId: actor.organizationId },
          });
      await tx.permissionTemplateItem.deleteMany({ where: { templateId: t.id } });
      await tx.permissionTemplateSensitive.deleteMany({ where: { templateId: t.id } });
      if (input.grants.length) {
        await tx.permissionTemplateItem.createMany({
          data: input.grants.map((g) => ({
            organizationId: actor.organizationId,
            templateId: t.id,
            module: g.module as PermissionModule,
            action: g.action as PermissionAction,
            scope: g.scope as RecordScope,
          })),
        });
      }
      if (input.sensitive.length) {
        await tx.permissionTemplateSensitive.createMany({
          data: input.sensitive.map((s) => ({
            organizationId: actor.organizationId,
            templateId: t.id,
            permission: s.replace("sensitive.", "") as DbSensitive,
          })),
        });
      }
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        actorIp: meta.ip,
        action: id ? "TEMPLATE_UPDATED" : "TEMPLATE_CREATED",
        entityType: "PermissionTemplate",
        entityId: t.id,
        ...(before ? { before: { ...before } } : {}),
        after: {
          name: input.name,
          grants: input.grants,
          sensitive: input.sensitive,
          maxDiscountBps: input.maxDiscountBps,
        },
        reason: input.reason,
        requestId: meta.requestId,
      });
      return t;
    });
    return this.getTemplate(actor, saved.id);
  }

  // ---- Preview / apply / copy -------------------------------------------------

  private async proposal(
    actor: Principal,
    current: AccessSnapshot,
    source:
      | {
          source: "explicit";
          grants: PermissionGrant[];
          sensitive: SensitivePermission[];
          maxDiscountBps: number;
        }
      | { source: "template"; templateId: string; mode: ApplyMode }
      | { source: "employee"; sourceEmployeeId: string },
  ): Promise<{ proposed: AccessSnapshot; templateId?: string; sourceRef?: string }> {
    if (source.source === "explicit") {
      return {
        proposed: {
          grants: source.grants,
          sensitive: source.sensitive,
          maxDiscountBps: source.maxDiscountBps,
        },
      };
    }
    if (source.source === "template") {
      const t = await this.loadTemplate(actor.organizationId, source.templateId);
      return {
        proposed: composeTemplate(current, this.templateSnapshot(t), source.mode),
        templateId: t.id,
        sourceRef: t.name,
      };
    }
    // Copying requires being able to SEE the source employee's access (scoped; 404 otherwise).
    const src = await this.employees.loadScoped(actor, "employees.view", source.sourceEmployeeId);
    if (src.isOwner)
      throw new InvalidInputException([
        {
          path: "sourceEmployeeId",
          code: "owner_not_copyable",
          message: "The owner's access is implicit and cannot be copied",
        },
      ]);
    const a = await this.employees.readAccess(src.id, false);
    return {
      proposed: { grants: a.grants, sensitive: a.sensitive, maxDiscountBps: a.maxDiscountBps },
      sourceRef: src.id,
    };
  }

  /** Dry run: what would change, whether the caller may do it, and the 2FA consequences. Writes nothing. */
  async preview(
    actor: Principal,
    employeeId: string,
    req: Parameters<AccessAdminService["proposal"]>[2],
  ) {
    const emp = await this.employees.loadScoped(actor, "employees.edit", employeeId);
    const cur = await this.employees.readAccess(emp.id, emp.isOwner);
    const current: AccessSnapshot = {
      grants: cur.grants,
      sensitive: cur.sensitive,
      maxDiscountBps: cur.maxDiscountBps,
    };
    const { proposed } = await this.proposal(actor, current, req);
    const violations = validateAccessChange({
      actor,
      target: { employeeId: emp.id, isOwner: emp.isOwner },
      before: current,
      after: proposed,
    });
    const before2fa = requiresSecondFactor(toPrincipalShape(current));
    const after2fa = requiresSecondFactor(toPrincipalShape(proposed));
    return {
      current,
      proposed,
      change: diffAccess(current, proposed),
      violations,
      secondFactorRequiredAfter: after2fa,
      sessionsWillBeRevoked: !before2fa && after2fa,
      currentPermissionsVersion: cur.permissionsVersion,
    };
  }

  async applyTemplate(
    actor: Principal,
    employeeId: string,
    input: {
      templateId: string;
      mode: ApplyMode;
      expectedPermissionsVersion: number;
      reason: string;
    },
    meta: Meta,
  ) {
    const emp = await this.employees.loadScoped(actor, "employees.edit", employeeId);
    const cur = await this.employees.readAccess(emp.id, emp.isOwner);
    const { proposed, templateId, sourceRef } = await this.proposal(actor, cur, {
      source: "template",
      templateId: input.templateId,
      mode: input.mode,
    });
    return this.employees.applyAccessChange(
      actor,
      emp,
      {
        ...proposed,
        expectedPermissionsVersion: input.expectedPermissionsVersion,
        reason: input.reason,
        source: "template",
        templateAppliedId: templateId ?? null,
        ...(sourceRef ? { sourceRef: `${sourceRef} (${input.mode})` } : {}),
      },
      meta,
    );
  }

  async copyFrom(
    actor: Principal,
    employeeId: string,
    input: { sourceEmployeeId: string; expectedPermissionsVersion: number; reason: string },
    meta: Meta,
  ) {
    const emp = await this.employees.loadScoped(actor, "employees.edit", employeeId);
    if (emp.id === input.sourceEmployeeId) {
      throw new InvalidInputException([
        { path: "sourceEmployeeId", code: "same_employee", message: "Choose a different employee" },
      ]);
    }
    const cur = await this.employees.readAccess(emp.id, emp.isOwner);
    const { proposed, sourceRef } = await this.proposal(actor, cur, {
      source: "employee",
      sourceEmployeeId: input.sourceEmployeeId,
    });
    return this.employees.applyAccessChange(
      actor,
      emp,
      {
        ...proposed,
        expectedPermissionsVersion: input.expectedPermissionsVersion,
        reason: input.reason,
        source: "copy",
        templateAppliedId: null,
        ...(sourceRef ? { sourceRef } : {}),
      },
      meta,
    );
  }

  /**
   * Re-applies a template to many employees. Each one goes through the same checks; failures are
   * reported per employee (SKIPPED with a reason), never silently ignored.
   */
  async reapplyTemplate(
    actor: Principal,
    templateId: string,
    input: { mode: ApplyMode; employeeIds?: string[] | undefined; reason: string },
    meta: Meta,
  ) {
    const t = await this.loadTemplate(actor.organizationId, templateId);
    const targets =
      input.employeeIds ??
      (
        await this.prisma.employee.findMany({
          // Default targets stay inside the caller's employees.edit scope, so the result never
          // reveals ids of employees the caller cannot see (D-050).
          where: {
            ...(employeeScopeWhere(actor, "employees.edit") as Prisma.EmployeeWhereInput),
            templateAppliedId: t.id,
          },
          select: { id: true },
          orderBy: { id: "asc" },
        })
      ).map((e) => e.id);
    const results: {
      employeeId: string;
      outcome: "UPDATED" | "UNCHANGED" | "SKIPPED";
      reason?: string;
    }[] = [];
    for (const employeeId of targets) {
      try {
        const emp = await this.employees.loadScoped(actor, "employees.edit", employeeId);
        const before = await this.employees.readAccess(emp.id, emp.isOwner);
        const proposed = composeTemplate(before, this.templateSnapshot(t), input.mode);
        const violations = validateAccessChange({
          actor,
          target: { employeeId: emp.id, isOwner: emp.isOwner },
          before,
          after: proposed,
        });
        if (violations.length > 0) {
          results.push({
            employeeId,
            outcome: "SKIPPED",
            reason: violations.map((v) => v.code).join(","),
          });
          continue;
        }
        const after = await this.employees.applyAccessChange(
          actor,
          emp,
          {
            ...proposed,
            expectedPermissionsVersion: null,
            reason: input.reason,
            source: "template",
            templateAppliedId: t.id,
            sourceRef: `${t.name} (re-apply, ${input.mode})`,
          },
          meta,
        );
        results.push({
          employeeId,
          outcome: after.permissionsVersion === before.permissionsVersion ? "UNCHANGED" : "UPDATED",
        });
      } catch (e) {
        if (e instanceof NotFoundException)
          results.push({ employeeId, outcome: "SKIPPED", reason: "NOT_FOUND_OR_OUT_OF_SCOPE" });
        else if (e instanceof ForbiddenException)
          results.push({ employeeId, outcome: "SKIPPED", reason: "FORBIDDEN" });
        else throw e;
      }
    }
    return { results };
  }

  // ---- Department memberships -----------------------------------------------

  /**
   * Replaces an employee's department memberships. Department scope changes effective access, so:
   * - non-owners may only add/remove departments they belong to, unless employees.edit scope is "all"
   * - nobody changes their own memberships or the owner's (except the owner editing themself)
   * - permissionsVersion is bumped; history is kept in the append-only audit log
   */
  async setMemberships(
    actor: Principal,
    employeeId: string,
    input: { primaryDepartmentId: string; additionalDepartmentIds: string[]; reason: string },
    meta: Meta,
  ) {
    const emp = await this.employees.loadScoped(actor, "employees.edit", employeeId);
    const selfOwner = actor.isOwner && emp.id === actor.employeeId;
    if (!selfOwner && (emp.isOwner || emp.id === actor.employeeId)) throw new ForbiddenException();
    const wanted = [input.primaryDepartmentId, ...input.additionalDepartmentIds];
    const depts = await this.prisma.department.findMany({
      where: { organizationId: actor.organizationId, id: { in: wanted }, archivedAt: null },
    });
    if (depts.length !== new Set(wanted).size) {
      throw new InvalidInputException([
        {
          path: "additionalDepartmentIds",
          code: "invalid_department",
          message: "Unknown or archived department",
        },
      ]);
    }
    const current = await this.prisma.departmentMembership.findMany({
      where: { employeeId: emp.id },
    });
    const curIds = new Set(current.map((m) => m.departmentId));
    const wantIds = new Set(wanted);
    const touched = [...wantIds]
      .filter((d) => !curIds.has(d))
      .concat([...curIds].filter((d) => !wantIds.has(d)));
    const editScope = scopeOf(actor, "employees.edit");
    if (!actor.isOwner && (editScope === undefined || scopeRank(editScope) < scopeRank("all"))) {
      const outside = touched.filter((d) => !actor.departmentIds.includes(d));
      if (outside.length > 0) throw new ForbiddenException();
    }
    const oldPrimary = current.find((m) => m.isPrimary)?.departmentId ?? null;
    if (touched.length === 0 && oldPrimary === input.primaryDepartmentId)
      return this.memberships(emp.id);
    await this.prisma.$transaction(async (tx) => {
      await tx.departmentMembership.deleteMany({
        where: { employeeId: emp.id, departmentId: { notIn: wanted } },
      });
      for (const d of wanted) {
        await tx.departmentMembership.upsert({
          where: { employeeId_departmentId: { employeeId: emp.id, departmentId: d } },
          create: {
            organizationId: emp.organizationId,
            employeeId: emp.id,
            departmentId: d,
            isPrimary: d === input.primaryDepartmentId,
          },
          update: { isPrimary: d === input.primaryDepartmentId },
        });
      }
      await tx.employee.update({
        where: { id: emp.id },
        data: { primaryDepartmentId: input.primaryDepartmentId },
      });
      await tx.user.update({
        where: { id: emp.userId },
        data: { permissionsVersion: { increment: 1 } },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        actorIp: meta.ip,
        action: "DEPARTMENT_MEMBERSHIP_CHANGED",
        entityType: "Employee",
        entityId: emp.id,
        before: { primaryDepartmentId: oldPrimary, departmentIds: [...curIds] },
        after: {
          primaryDepartmentId: input.primaryDepartmentId,
          departmentIds: wanted,
          added: [...wantIds].filter((d) => !curIds.has(d)),
          removed: [...curIds].filter((d) => !wantIds.has(d)),
        },
        reason: input.reason,
        requestId: meta.requestId,
      });
    });
    return this.memberships(emp.id);
  }

  private async memberships(employeeId: string) {
    const ms = await this.prisma.departmentMembership.findMany({
      where: { employeeId },
      include: { department: { select: { name: true } } },
      orderBy: { isPrimary: "desc" },
    });
    return ms.map((m) => ({
      departmentId: m.departmentId,
      departmentName: m.department.name,
      isPrimary: m.isPrimary,
    }));
  }

  /** Membership history reconstructed from the append-only audit log. */
  async membershipHistory(actor: Principal, employeeId: string) {
    const emp = await this.employees.loadScoped(actor, "employees.view", employeeId);
    const rows = await this.prisma.auditLog.findMany({
      where: {
        organizationId: actor.organizationId,
        entityType: "Employee",
        entityId: emp.id,
        action: { in: ["DEPARTMENT_MEMBERSHIP_CHANGED", "EMPLOYEE_INVITED"] },
      },
      orderBy: { at: "asc" },
    });
    const names = new Map(
      (
        await this.prisma.department.findMany({
          where: { organizationId: actor.organizationId },
          select: { id: true, name: true },
        })
      ).map((d) => [d.id, d.name]),
    );
    const out: {
      at: string;
      action: "ADDED" | "REMOVED" | "PRIMARY_CHANGED";
      departmentId: string;
      departmentName: string | null;
      actorUserId: string | null;
      reason: string | null;
    }[] = [];
    for (const r of rows) {
      const after = (r.after ?? {}) as {
        primaryDepartmentId?: string;
        added?: string[];
        removed?: string[];
      };
      const before = (r.before ?? {}) as { primaryDepartmentId?: string | null };
      const base = { at: r.at.toISOString(), actorUserId: r.actorUserId, reason: r.reason };
      if (r.action === "EMPLOYEE_INVITED" && after.primaryDepartmentId) {
        out.push({
          ...base,
          action: "ADDED",
          departmentId: after.primaryDepartmentId,
          departmentName: names.get(after.primaryDepartmentId) ?? null,
        });
        continue;
      }
      for (const d of after.added ?? [])
        out.push({
          ...base,
          action: "ADDED",
          departmentId: d,
          departmentName: names.get(d) ?? null,
        });
      for (const d of after.removed ?? [])
        out.push({
          ...base,
          action: "REMOVED",
          departmentId: d,
          departmentName: names.get(d) ?? null,
        });
      if (after.primaryDepartmentId && before.primaryDepartmentId !== after.primaryDepartmentId) {
        out.push({
          ...base,
          action: "PRIMARY_CHANGED",
          departmentId: after.primaryDepartmentId,
          departmentName: names.get(after.primaryDepartmentId) ?? null,
        });
      }
    }
    return out;
  }

  /** Used by access review. */
  async activeSessionCount(userId: string): Promise<number> {
    return this.prisma.session.count({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
    });
  }
}
