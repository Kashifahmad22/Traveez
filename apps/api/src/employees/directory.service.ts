import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { employeeListQuerySchema, updateEmployeeProfileRequestSchema } from "@ghar/contracts";
import {
  type EmployeeDetail,
  type EmployeeSummary,
  type PermissionKey,
  activationStatusSchema,
  employeeDetailSchema,
  employeeSummarySchema,
  pageResultSchema,
} from "@ghar/contracts";
import type { z } from "zod";
import { type Principal } from "../access/access-core";
import { canAccessEmployee, employeeScopeWhere } from "../access/employee-scope";
import { InvalidInputException } from "../access/exceptions";
import { AuditService } from "../audit/audit.service";
import { PrismaService } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { type Meta } from "./employees.service";
type ListQuery = z.output<typeof employeeListQuerySchema>;
type ProfileUpdate = z.output<typeof updateEmployeeProfileRequestSchema>;
type ActivationStatus = z.output<typeof activationStatusSchema>;

const EMPLOYEE_INCLUDE = {
  user: {
    select: { email: true, status: true, lastLoginAt: true, phoneE164: true },
  },
  primaryDepartment: { select: { id: true, name: true } },
  memberships: {
    include: { department: { select: { name: true } } },
    orderBy: [{ isPrimary: "desc" }, { department: { name: "asc" } }],
  },
} satisfies Prisma.EmployeeInclude;

type EmployeeRow = Prisma.EmployeeGetPayload<{ include: typeof EMPLOYEE_INCLUDE }>;

const pageSchema = pageResultSchema(employeeSummarySchema);
type EmployeePage = z.output<typeof pageSchema>;

function isoDate(d: Date | null): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

function toSummary(e: EmployeeRow, ownerUserId: string | null): EmployeeSummary {
  return employeeSummarySchema.parse({
    id: e.id,
    userId: e.userId,
    name: e.name,
    email: e.user.email,
    designation: e.designation,
    employeeCode: e.employeeCode,
    status: e.user.status,
    isOwner: ownerUserId !== null && e.userId === ownerUserId,
    primaryDepartment: e.primaryDepartment
      ? { id: e.primaryDepartment.id, name: e.primaryDepartment.name }
      : null,
    lastLoginAt: e.user.lastLoginAt ? e.user.lastLoginAt.toISOString() : null,
    createdAt: e.createdAt.toISOString(),
  });
}

function toDetail(e: EmployeeRow, ownerUserId: string | null): EmployeeDetail {
  return employeeDetailSchema.parse({
    ...toSummary(e, ownerUserId),
    phoneE164: e.user.phoneE164,
    managerId: e.managerId,
    joinDate: isoDate(e.joinDate),
    templateAppliedId: e.templateAppliedId,
    departments: e.memberships.map((m) => ({
      departmentId: m.departmentId,
      departmentName: m.department.name,
      isPrimary: m.isPrimary,
    })),
  });
}

function invitationState(
  inv: { usedAt: Date | null; revokedAt: Date | null; expiresAt: Date },
  now: Date,
): "USED" | "REVOKED" | "EXPIRED" | "PENDING" {
  if (inv.usedAt) return "USED";
  if (inv.revokedAt) return "REVOKED";
  if (inv.expiresAt <= now) return "EXPIRED";
  return "PENDING";
}

function isUniqueViolation(e: unknown): boolean {
  return typeof e === "object" && e !== null && "code" in e && e.code === "P2002";
}

/** Upper bound on manager-chain walks; the DB trigger is the authoritative cycle guard. */
const MAX_MANAGER_DEPTH = 10_000;

const MANAGER_CYCLE_MARKER = "Manager hierarchy cycle";

/** True when the error came from the employee_manager_no_cycle trigger (raised as check_violation). */
export function isManagerCycleViolation(e: unknown): boolean {
  const seen = new Set<unknown>();
  const visit = (v: unknown): boolean => {
    if (v === null || v === undefined || seen.has(v)) return false;
    if (typeof v === "string") return v.includes(MANAGER_CYCLE_MARKER);
    if (typeof v !== "object") return false;
    seen.add(v);
    if (v instanceof Error && v.message.includes(MANAGER_CYCLE_MARKER)) return true;
    return (
      Object.values(v as Record<string, unknown>).some(visit) || ("cause" in v && visit(v.cause))
    );
  };
  return visit(e);
}

function managerCycleError(): InvalidInputException {
  return new InvalidInputException([
    {
      path: "managerId",
      code: "manager_cycle",
      message: "This manager would create a circular reporting line",
    },
  ]);
}

/** Employee directory (list, detail, activation status, profile edit). Record scope on every read. */
@Injectable()
export class DirectoryService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private async ownerUserId(organizationId: string): Promise<string | null> {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { ownerUserId: true },
    });
    return org?.ownerUserId ?? null;
  }

  /** Loads one employee and applies record scope for `key`. Missing, other-org and out-of-scope all 404. */
  private async loadScoped(
    p: Principal,
    key: PermissionKey,
    employeeId: string,
  ): Promise<EmployeeRow> {
    const e = await this.prisma.employee.findFirst({
      where: { id: employeeId, organizationId: p.organizationId },
      include: EMPLOYEE_INCLUDE,
    });
    if (!e || !canAccessEmployee(p, key, e)) throw new NotFoundException();
    return e;
  }

  async list(p: Principal, q: ListQuery): Promise<EmployeePage> {
    const filters: Prisma.EmployeeWhereInput[] = [
      employeeScopeWhere(p, "employees.view") as Prisma.EmployeeWhereInput,
    ];
    if (q.status) filters.push({ user: { status: q.status } });
    if (q.departmentId) filters.push({ primaryDepartmentId: q.departmentId });
    if (q.q) {
      filters.push({
        OR: [
          { name: { contains: q.q, mode: "insensitive" } },
          { user: { email: { contains: q.q, mode: "insensitive" } } },
        ],
      });
    }
    const where: Prisma.EmployeeWhereInput = { AND: filters };
    const [total, rows, ownerUserId] = await Promise.all([
      this.prisma.employee.count({ where }),
      this.prisma.employee.findMany({
        where,
        include: EMPLOYEE_INCLUDE,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.ownerUserId(p.organizationId),
    ]);
    return pageSchema.parse({
      items: rows.map((r) => toSummary(r, ownerUserId)),
      page: q.page,
      pageSize: q.pageSize,
      total,
    });
  }

  async detail(p: Principal, employeeId: string): Promise<EmployeeDetail> {
    const e = await this.loadScoped(p, "employees.view", employeeId);
    return toDetail(e, await this.ownerUserId(p.organizationId));
  }

  async activation(p: Principal, employeeId: string): Promise<ActivationStatus> {
    const e = await this.loadScoped(p, "employees.view", employeeId);
    const [inv, credential, user] = await Promise.all([
      this.prisma.userInvitation.findFirst({
        where: { organizationId: p.organizationId, userId: e.userId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      }),
      this.prisma.totpCredential.findUnique({
        where: { userId: e.userId },
        select: { enabledAt: true },
      }),
      // Only the presence of a hash is read; the hash itself never leaves this method.
      this.prisma.user.findUniqueOrThrow({
        where: { id: e.userId },
        select: { passwordHash: true },
      }),
    ]);
    return activationStatusSchema.parse({
      employeeId: e.id,
      status: e.user.status,
      hasPassword: user.passwordHash !== null,
      totpEnabled: credential?.enabledAt != null,
      lastLoginAt: e.user.lastLoginAt ? e.user.lastLoginAt.toISOString() : null,
      latestInvitation: inv
        ? {
            issuedAt: inv.createdAt.toISOString(),
            expiresAt: inv.expiresAt.toISOString(),
            state: invitationState(inv, new Date()),
          }
        : null,
    });
  }

  async updateProfile(
    p: Principal,
    employeeId: string,
    input: ProfileUpdate,
    meta: Meta,
  ): Promise<EmployeeDetail> {
    const org = p.organizationId;
    const e = await this.loadScoped(p, "employees.edit", employeeId);
    // Only the owner may edit the owner's profile; anyone else gets the same 404 as a missing record.
    const ownerUserId = await this.ownerUserId(org);
    if (ownerUserId !== null && e.userId === ownerUserId && !p.isOwner)
      throw new NotFoundException();

    if (input.managerId) {
      if (input.managerId === e.id) {
        throw new InvalidInputException([
          {
            path: "managerId",
            code: "self_manager",
            message: "An employee cannot manage themselves",
          },
        ]);
      }
      const manager = await this.prisma.employee.findFirst({
        where: { id: input.managerId, organizationId: org },
        select: { id: true },
      });
      if (!manager) {
        throw new InvalidInputException([
          {
            path: "managerId",
            code: "invalid_manager",
            message: "Manager must be an employee of this organisation",
          },
        ]);
      }
      // Indirect cycle: walk up from the proposed manager; reaching this employee means a loop.
      // Fast, friendly check only — the DB trigger re-checks under a per-org lock (race-safe).
      let cursor: string | null = manager.id;
      for (let depth = 0; cursor !== null && depth < MAX_MANAGER_DEPTH; depth++) {
        if (cursor === e.id) throw managerCycleError();
        const next: { managerId: string | null } | null = await this.prisma.employee.findFirst({
          where: { id: cursor, organizationId: org },
          select: { managerId: true },
        });
        cursor = next?.managerId ?? null;
      }
    }
    if (input.employeeCode) {
      const clash = await this.prisma.employee.findFirst({
        where: { organizationId: org, employeeCode: input.employeeCode, NOT: { id: e.id } },
        select: { id: true },
      });
      if (clash) {
        throw new InvalidInputException([
          {
            path: "employeeCode",
            code: "duplicate",
            message: "This employee code is already in use",
          },
        ]);
      }
    }

    // Diff only the fields the request actually changes.
    const before: Record<string, string | null> = {};
    const after: Record<string, string | null> = {};
    const diff = (field: string, prev: string | null, next: string | null | undefined) => {
      if (next === undefined || next === prev) return;
      before[field] = prev;
      after[field] = next;
    };
    diff("name", e.name, input.name);
    diff("designation", e.designation, input.designation);
    diff("employeeCode", e.employeeCode, input.employeeCode);
    diff("phoneE164", e.user.phoneE164, input.phoneE164);
    diff("managerId", e.managerId, input.managerId);
    diff("joinDate", isoDate(e.joinDate), input.joinDate);
    if (Object.keys(after).length === 0) return toDetail(e, ownerUserId);

    const employeeData: Prisma.EmployeeUncheckedUpdateInput = {};
    if (input.name !== undefined && "name" in after) employeeData.name = input.name;
    if ("designation" in after) employeeData.designation = input.designation ?? null;
    if ("employeeCode" in after) employeeData.employeeCode = input.employeeCode ?? null;
    if ("managerId" in after) employeeData.managerId = input.managerId ?? null;
    if ("joinDate" in after)
      employeeData.joinDate = input.joinDate ? new Date(`${input.joinDate}T00:00:00.000Z`) : null;
    const userData: Prisma.UserUpdateInput = {};
    if ("phoneE164" in after) userData.phoneE164 = input.phoneE164 ?? null;

    try {
      await this.prisma.$transaction(async (tx) => {
        if (Object.keys(employeeData).length > 0)
          await tx.employee.update({ where: { id: e.id }, data: employeeData });
        if (Object.keys(userData).length > 0)
          await tx.user.update({ where: { id: e.userId }, data: userData });
        await this.audit.record(tx, {
          organizationId: org,
          actorUserId: p.userId,
          actorIp: meta.ip,
          action: "EMPLOYEE_PROFILE_UPDATED",
          entityType: "Employee",
          entityId: e.id,
          before,
          after,
          reason: input.reason,
          requestId: meta.requestId,
        });
      });
    } catch (err) {
      if (isManagerCycleViolation(err)) throw managerCycleError();
      if (isUniqueViolation(err)) {
        throw new InvalidInputException([
          {
            path: "employeeCode",
            code: "duplicate",
            message: "This employee code is already in use",
          },
        ]);
      }
      throw err;
    }
    return this.detail(p, e.id);
  }
}
