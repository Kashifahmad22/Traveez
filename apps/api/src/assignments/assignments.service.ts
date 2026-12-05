/**
 * Resource assignments (BE-005, orchestrator-owned). Rules:
 * - The caller needs `<module>.assign` for the resource type's module (hotels/transport/…).
 * - The ASSIGNEE must already hold `<module>.view`: a transport employee can never receive a HOTEL
 *   assignment (cross-category rejection), and an assignment never grants module access by itself.
 * - With `assign` scope below "all", the caller may only manage resources currently assigned to
 *   themselves ("own"/"assigned") or to members of their departments ("department").
 * - History is kept: ending sets unassignedAt; transfers end + create. Every change is audited.
 * Resource rows (hotels, vendors…) arrive in Phase 3; existence checks are added then.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  type PermissionKey,
  RESOURCE_TYPE_MODULE,
  type ResourceType,
  scopeRank,
} from "@ghar/contracts";
import { can, type Principal, scopeOf } from "../access/access-core";
import { InvalidInputException, PermissionDeniedException } from "../access/exceptions";
import { AuditService } from "../audit/audit.service";
import { PrismaService, type Tx } from "../db/prisma.service";
import { EmployeesService, type Meta } from "../employees/employees.service";
import type { AssignmentRole } from "../generated/prisma/client";

const moduleOf = (t: ResourceType) => RESOURCE_TYPE_MODULE[t];

@Injectable()
export class AssignmentsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(EmployeesService) private readonly employees: EmployeesService,
  ) {}

  private requireAssign(actor: Principal, type: ResourceType): void {
    const k = `${moduleOf(type)}.assign` as PermissionKey;
    if (!can(actor, k)) throw new PermissionDeniedException(k);
  }

  /** Can the caller manage assignments of this resource (record scope of `<module>.assign`)? */
  private async canManage(
    actor: Principal,
    type: ResourceType,
    resourceId: string,
  ): Promise<boolean> {
    const s = scopeOf(actor, `${moduleOf(type)}.assign` as PermissionKey);
    if (s === undefined) return false;
    if (s === "all") return true;
    const assignees = await this.prisma.resourceAssignment.findMany({
      where: {
        organizationId: actor.organizationId,
        resourceType: type,
        resourceId,
        unassignedAt: null,
      },
      select: { employeeId: true, employee: { select: { primaryDepartmentId: true } } },
    });
    if (assignees.some((a) => a.employeeId === actor.employeeId)) return true;
    return (
      scopeRank(s) >= scopeRank("department") &&
      assignees.some(
        (a) =>
          a.employee.primaryDepartmentId !== null &&
          actor.departmentIds.includes(a.employee.primaryDepartmentId),
      )
    );
  }

  /** Assignee must be an employee of the org, not deactivated, holding `<module>.view` (owner always qualifies). */
  private async assertAssignee(organizationId: string, employeeId: string, type: ResourceType) {
    const e = await this.prisma.employee.findFirst({
      where: { id: employeeId, organizationId },
      include: {
        user: { select: { status: true, ownedOrganization: { select: { id: true } } } },
        permissions: { where: { module: moduleOf(type), action: "view" }, select: { scope: true } },
      },
    });
    if (!e || e.user.status === "DEACTIVATED") {
      throw new InvalidInputException([
        {
          path: "employeeId",
          code: "invalid_assignee",
          message: "Unknown or deactivated employee",
        },
      ]);
    }
    const isOwner = e.user.ownedOrganization?.id === organizationId;
    if (!isOwner && e.permissions.length === 0) {
      throw new InvalidInputException([
        {
          path: "employeeId",
          code: "assignee_lacks_module",
          message: `This employee has no ${moduleOf(type)} access; grant ${moduleOf(type)}.view first`,
        },
      ]);
    }
    return e;
  }

  private async record(
    tx: Tx,
    actor: Principal,
    meta: Meta,
    action: string,
    entityId: string,
    before: object | undefined,
    after: object,
    reason?: string,
  ) {
    await this.audit.record(tx, {
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      actorIp: meta.ip,
      action,
      entityType: "ResourceAssignment",
      entityId,
      ...(before ? { before: before as never } : {}),
      after: after as never,
      reason,
      requestId: meta.requestId,
    });
  }

  async create(
    actor: Principal,
    input: {
      resourceType: ResourceType;
      resourceId: string;
      employeeId: string;
      role: AssignmentRole;
      reason?: string | undefined;
    },
    meta: Meta,
  ) {
    this.requireAssign(actor, input.resourceType);
    await this.assertAssignee(actor.organizationId, input.employeeId, input.resourceType);
    const existing = await this.prisma.resourceAssignment.count({
      where: {
        organizationId: actor.organizationId,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        unassignedAt: null,
      },
    });
    // A brand-new resource (no assignees yet) may be assigned by anyone holding .assign; afterwards scope applies.
    if (existing > 0 && !(await this.canManage(actor, input.resourceType, input.resourceId)))
      throw new NotFoundException();
    const dup = await this.prisma.resourceAssignment.findFirst({
      where: {
        organizationId: actor.organizationId,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        employeeId: input.employeeId,
        unassignedAt: null,
      },
    });
    if (dup)
      throw new InvalidInputException([
        { path: "employeeId", code: "already_assigned", message: "Already assigned" },
      ]);
    // Commit first, then read: a read through the main client cannot see the uncommitted row.
    const id = await this.prisma.$transaction(async (tx) => {
      const a = await tx.resourceAssignment.create({
        data: {
          organizationId: actor.organizationId,
          resourceType: input.resourceType,
          resourceId: input.resourceId,
          employeeId: input.employeeId,
          role: input.role,
          assignedById: actor.employeeId,
          ...(input.reason ? { reason: input.reason } : {}),
        },
      });
      await this.record(
        tx,
        actor,
        meta,
        "ASSIGNMENT_CREATED",
        a.id,
        undefined,
        {
          resourceType: a.resourceType,
          resourceId: a.resourceId,
          employeeId: a.employeeId,
          role: a.role,
        },
        input.reason,
      );
      return a.id;
    });
    return this.view(id);
  }

  private async loadManaged(actor: Principal, assignmentId: string) {
    const a = await this.prisma.resourceAssignment.findFirst({
      where: { id: assignmentId, organizationId: actor.organizationId },
    });
    if (!a) throw new NotFoundException();
    this.requireAssign(actor, a.resourceType);
    if (!(await this.canManage(actor, a.resourceType, a.resourceId))) throw new NotFoundException();
    if (a.unassignedAt)
      throw new InvalidInputException([
        { path: "", code: "already_ended", message: "This assignment has already ended" },
      ]);
    return a;
  }

  async end(actor: Principal, assignmentId: string, reason: string, meta: Meta) {
    const a = await this.loadManaged(actor, assignmentId);
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.resourceAssignment.updateMany({
        where: { id: a.id, unassignedAt: null },
        data: { unassignedAt: new Date() },
      });
      if (r.count !== 1)
        throw new InvalidInputException([
          { path: "", code: "already_ended", message: "This assignment has already ended" },
        ]);
      await this.record(
        tx,
        actor,
        meta,
        "ASSIGNMENT_ENDED",
        a.id,
        { employeeId: a.employeeId },
        { resourceType: a.resourceType, resourceId: a.resourceId, employeeId: a.employeeId },
        reason,
      );
    });
    return this.view(a.id);
  }

  async transfer(
    actor: Principal,
    assignmentId: string,
    toEmployeeId: string,
    reason: string,
    meta: Meta,
  ) {
    const a = await this.loadManaged(actor, assignmentId);
    if (a.employeeId === toEmployeeId)
      throw new InvalidInputException([
        {
          path: "toEmployeeId",
          code: "same_employee",
          message: "Already assigned to this employee",
        },
      ]);
    await this.assertAssignee(actor.organizationId, toEmployeeId, a.resourceType);
    return this.prisma
      .$transaction(async (tx) => {
        const r = await tx.resourceAssignment.updateMany({
          where: { id: a.id, unassignedAt: null },
          data: { unassignedAt: new Date() },
        });
        if (r.count !== 1)
          throw new InvalidInputException([
            { path: "", code: "already_ended", message: "This assignment has already ended" },
          ]);
        const n = await tx.resourceAssignment.create({
          data: {
            organizationId: a.organizationId,
            resourceType: a.resourceType,
            resourceId: a.resourceId,
            employeeId: toEmployeeId,
            role: a.role,
            assignedById: actor.employeeId,
            reason,
          },
        });
        await this.record(
          tx,
          actor,
          meta,
          "ASSIGNMENT_TRANSFERRED",
          n.id,
          { assignmentId: a.id, employeeId: a.employeeId },
          {
            resourceType: a.resourceType,
            resourceId: a.resourceId,
            employeeId: toEmployeeId,
            fromAssignmentId: a.id,
          },
          reason,
        );
        return n.id;
      })
      .then((id) => this.view(id));
  }

  /** Moves every active assignment of the given types. Requires `<module>.assign` at scope "all". */
  async bulkTransfer(
    actor: Principal,
    input: {
      fromEmployeeId: string;
      toEmployeeId: string;
      resourceTypes: ResourceType[];
      reason: string;
    },
    meta: Meta,
  ) {
    for (const t of input.resourceTypes) {
      const k = `${moduleOf(t)}.assign` as PermissionKey;
      if (scopeOf(actor, k) !== "all") throw new PermissionDeniedException(k);
      await this.assertAssignee(actor.organizationId, input.toEmployeeId, t);
    }
    const from = await this.prisma.employee.findFirst({
      where: { id: input.fromEmployeeId, organizationId: actor.organizationId },
    });
    if (!from) throw new NotFoundException();
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.resourceAssignment.findMany({
        where: {
          organizationId: actor.organizationId,
          employeeId: from.id,
          unassignedAt: null,
          resourceType: { in: input.resourceTypes },
        },
      });
      const now = new Date();
      for (const a of rows) {
        await tx.resourceAssignment.update({ where: { id: a.id }, data: { unassignedAt: now } });
        const already = await tx.resourceAssignment.findFirst({
          where: {
            organizationId: a.organizationId,
            resourceType: a.resourceType,
            resourceId: a.resourceId,
            employeeId: input.toEmployeeId,
            unassignedAt: null,
          },
        });
        const n =
          already ??
          (await tx.resourceAssignment.create({
            data: {
              organizationId: a.organizationId,
              resourceType: a.resourceType,
              resourceId: a.resourceId,
              employeeId: input.toEmployeeId,
              role: a.role,
              assignedById: actor.employeeId,
              reason: input.reason,
            },
          }));
        await this.record(
          tx,
          actor,
          meta,
          "ASSIGNMENT_TRANSFERRED",
          n.id,
          { assignmentId: a.id, employeeId: a.employeeId },
          {
            resourceType: a.resourceType,
            resourceId: a.resourceId,
            employeeId: input.toEmployeeId,
            fromAssignmentId: a.id,
            bulk: true,
          },
          input.reason,
        );
      }
      return { transferred: rows.length };
    });
  }

  /** Assignment history of one employee (scoped by employees.view on the employee). */
  async forEmployee(
    actor: Principal,
    employeeId: string,
    q: { resourceType?: ResourceType | undefined; includeEnded: boolean },
  ) {
    const emp = await this.employees.loadScoped(actor, "employees.view", employeeId);
    const rows = await this.prisma.resourceAssignment.findMany({
      where: {
        organizationId: actor.organizationId,
        employeeId: emp.id,
        ...(q.resourceType ? { resourceType: q.resourceType } : {}),
        ...(q.includeEnded ? {} : { unassignedAt: null }),
      },
      include: { employee: { select: { name: true } } },
      orderBy: { assignedAt: "desc" },
    });
    return rows.map((a) => this.toView(a));
  }

  /** Current assignees of one resource; needs `<module>.view` for its type. */
  async forResource(actor: Principal, type: ResourceType, resourceId: string) {
    const k = `${moduleOf(type)}.view` as PermissionKey;
    if (!can(actor, k)) throw new PermissionDeniedException(k);
    const rows = await this.prisma.resourceAssignment.findMany({
      where: {
        organizationId: actor.organizationId,
        resourceType: type,
        resourceId,
        unassignedAt: null,
      },
      include: { employee: { select: { name: true } } },
    });
    return rows.map((a) => this.toView(a));
  }

  private async view(id: string) {
    const a = await this.prisma.resourceAssignment.findUniqueOrThrow({
      where: { id },
      include: { employee: { select: { name: true } } },
    });
    return this.toView(a);
  }

  private toView(a: {
    id: string;
    resourceType: ResourceType;
    resourceId: string;
    employeeId: string;
    role: AssignmentRole;
    assignedById: string;
    assignedAt: Date;
    unassignedAt: Date | null;
    reason: string | null;
    employee: { name: string };
  }) {
    return {
      id: a.id,
      resourceType: a.resourceType,
      resourceId: a.resourceId,
      employeeId: a.employeeId,
      role: a.role,
      assignedById: a.assignedById,
      assignedAt: a.assignedAt.toISOString(),
      unassignedAt: a.unassignedAt?.toISOString() ?? null,
      employeeName: a.employee.name,
      reason: a.reason,
    };
  }
}
