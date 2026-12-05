import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { createDepartmentRequestSchema, updateDepartmentRequestSchema } from "@ghar/contracts";
import {
  type Department,
  type FieldError,
  departmentMemberSchema,
  departmentSchema,
} from "@ghar/contracts";
import type { z } from "zod";
import { type Principal } from "../access/access-core";
import { employeeScopeWhere } from "../access/employee-scope";
import { InvalidInputException } from "../access/exceptions";
import { AuditService } from "../audit/audit.service";
import { PrismaService } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";

type CreateDepartmentRequest = z.output<typeof createDepartmentRequestSchema>;
type UpdateDepartmentRequest = z.output<typeof updateDepartmentRequestSchema>;
type DepartmentMember = z.output<typeof departmentMemberSchema>;

export interface Meta {
  ip?: string | undefined;
  requestId?: string | undefined;
}

type DepartmentRow = {
  id: string;
  name: string;
  code: string;
  isSystem: boolean;
  archivedAt: Date | null;
};

function toDepartment(d: DepartmentRow): Department {
  return departmentSchema.parse({
    id: d.id,
    name: d.name,
    code: d.code,
    isSystem: d.isSystem,
    archived: d.archivedAt !== null,
  });
}

function isUniqueViolation(e: unknown): boolean {
  return typeof e === "object" && e !== null && "code" in e && e.code === "P2002";
}

@Injectable()
export class DepartmentsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Org-scoped lookup; missing and other-organisation both 404. */
  private async loadDepartment(organizationId: string, id: string): Promise<DepartmentRow> {
    const d = await this.prisma.department.findFirst({ where: { id, organizationId } });
    if (!d) throw new NotFoundException();
    return d;
  }

  /** Field-level duplicate checks for name and code (only the fields being written). */
  private async duplicateErrors(
    organizationId: string,
    input: { name?: string | undefined; code?: string | undefined },
    excludeId?: string,
  ): Promise<FieldError[]> {
    const or: Prisma.DepartmentWhereInput[] = [];
    if (input.name !== undefined) or.push({ name: input.name });
    if (input.code !== undefined) or.push({ code: input.code });
    if (or.length === 0) return [];
    const rows = await this.prisma.department.findMany({
      where: { organizationId, OR: or, ...(excludeId ? { id: { not: excludeId } } : {}) },
      select: { name: true, code: true },
    });
    const errors: FieldError[] = [];
    if (input.name !== undefined && rows.some((r) => r.name === input.name))
      errors.push({
        path: "name",
        code: "duplicate",
        message: "A department with this name already exists",
      });
    if (input.code !== undefined && rows.some((r) => r.code === input.code))
      errors.push({
        path: "code",
        code: "duplicate",
        message: "A department with this code already exists",
      });
    return errors;
  }

  async list(p: Principal, includeArchived: boolean): Promise<Department[]> {
    const rows = await this.prisma.department.findMany({
      where: {
        organizationId: p.organizationId,
        ...(includeArchived ? {} : { archivedAt: null }),
      },
      orderBy: [{ name: "asc" }],
    });
    return rows.map(toDepartment);
  }

  async create(p: Principal, input: CreateDepartmentRequest, meta: Meta): Promise<Department> {
    const org = p.organizationId;
    const dup = await this.duplicateErrors(org, input);
    if (dup.length > 0) throw new InvalidInputException(dup);
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const d = await tx.department.create({
          data: { organizationId: org, name: input.name, code: input.code },
        });
        await this.audit.record(tx, {
          organizationId: org,
          actorUserId: p.userId,
          actorIp: meta.ip,
          action: "DEPARTMENT_CREATED",
          entityType: "Department",
          entityId: d.id,
          after: { name: d.name, code: d.code },
          requestId: meta.requestId,
        });
        return d;
      });
      return toDepartment(created);
    } catch (e) {
      if (isUniqueViolation(e)) {
        throw new InvalidInputException(await this.duplicateErrors(org, input));
      }
      throw e;
    }
  }

  async update(
    p: Principal,
    id: string,
    input: UpdateDepartmentRequest,
    meta: Meta,
  ): Promise<Department> {
    const org = p.organizationId;
    const current = await this.loadDepartment(org, id);
    const dup = await this.duplicateErrors(org, input, id);
    if (dup.length > 0) throw new InvalidInputException(dup);

    const before: Record<string, string> = {};
    const after: Record<string, string> = {};
    if (input.name !== undefined && input.name !== current.name) {
      before.name = current.name;
      after.name = input.name;
    }
    if (input.code !== undefined && input.code !== current.code) {
      before.code = current.code;
      after.code = input.code;
    }
    if (Object.keys(after).length === 0) return toDepartment(current);

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const data: Prisma.DepartmentUpdateInput = {};
        if (after.name !== undefined) data.name = after.name;
        if (after.code !== undefined) data.code = after.code;
        const d = await tx.department.update({ where: { id: current.id }, data });
        await this.audit.record(tx, {
          organizationId: org,
          actorUserId: p.userId,
          actorIp: meta.ip,
          action: "DEPARTMENT_UPDATED",
          entityType: "Department",
          entityId: d.id,
          before,
          after,
          reason: input.reason,
          requestId: meta.requestId,
        });
        return d;
      });
      return toDepartment(updated);
    } catch (e) {
      if (isUniqueViolation(e)) {
        throw new InvalidInputException(await this.duplicateErrors(org, input, id));
      }
      throw e;
    }
  }

  /**
   * Archives (never deletes). Refused while any membership belongs to a non-deactivated user.
   * Archiving an already archived department is a no-op that returns the current state.
   */
  async archive(p: Principal, id: string, reason: string, meta: Meta): Promise<Department> {
    const org = p.organizationId;
    const current = await this.loadDepartment(org, id);
    if (current.archivedAt !== null) return toDepartment(current);

    const archived = await this.prisma.$transaction(async (tx) => {
      const inUse = await tx.departmentMembership.count({
        where: {
          organizationId: org,
          departmentId: current.id,
          employee: { user: { status: { not: "DEACTIVATED" } } },
        },
      });
      if (inUse > 0) {
        throw new InvalidInputException([
          {
            path: "id",
            code: "department_in_use",
            message: "Department still has active members; move them to another department first",
          },
        ]);
      }
      const now = new Date();
      const d = await tx.department.update({
        where: { id: current.id },
        data: { archivedAt: now },
      });
      await this.audit.record(tx, {
        organizationId: org,
        actorUserId: p.userId,
        actorIp: meta.ip,
        action: "DEPARTMENT_ARCHIVED",
        entityType: "Department",
        entityId: d.id,
        before: { archivedAt: null },
        after: { archivedAt: now.toISOString() },
        reason,
        requestId: meta.requestId,
      });
      return d;
    });
    return toDepartment(archived);
  }

  /** Members the caller may see (employees.view record scope applied to the employee). */
  async members(p: Principal, id: string): Promise<DepartmentMember[]> {
    const dept = await this.loadDepartment(p.organizationId, id);
    const rows = await this.prisma.departmentMembership.findMany({
      where: {
        organizationId: p.organizationId,
        departmentId: dept.id,
        employee: employeeScopeWhere(p, "employees.view") as Prisma.EmployeeWhereInput,
      },
      include: {
        employee: {
          select: { id: true, name: true, user: { select: { email: true, status: true } } },
        },
      },
      orderBy: { employee: { name: "asc" } },
    });
    return rows.map((m) =>
      departmentMemberSchema.parse({
        employeeId: m.employee.id,
        name: m.employee.name,
        email: m.employee.user.email,
        status: m.employee.user.status,
        isPrimary: m.isPrimary,
      }),
    );
  }
}
