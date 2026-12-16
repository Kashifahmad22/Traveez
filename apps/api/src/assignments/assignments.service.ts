/**
 * Resource assignments (BE-005, orchestrator-owned). Rules:
 * - The caller needs `<module>.assign` for the resource type's module (hotels/transport/…).
 * - The ASSIGNEE must already hold `<module>.view`: a transport employee can never receive a HOTEL
 *   assignment (cross-category rejection), and an assignment never grants module access by itself.
 * - With `assign` scope below "all", the caller may only manage resources currently assigned to
 *   themselves ("own"/"assigned") or to members of their departments ("department").
 * - Non-owners never assign a resource to themselves (an assignment widens "assigned"-scope record
 *   access, so that would be a self-grant). Below "all", the new assignee must belong (primary
 *   department) to one of the caller's departments (D-050).
 * - Reading assignees of a resource follows `<module>.view` record scope; an employee's assignment
 *   history only lists resource types whose `<module>.view` the caller holds.
 * - History is kept: ending sets unassignedAt; transfers end + create. Every change is audited.
 * - ENQUIRY resources (CRM-4-BE): the enquiry must exist in the caller's organisation and lie in the
 *   caller's enquiry record scope (`enquiries.assign` to manage, `enquiries.view` to read).
 * - CUSTOMER resources (CRM-1): the customer must exist in the caller's organisation and lie in the
 *   caller's customer record scope (`customers.assign` to manage, `customers.view` to read), decided
 *   by CustomerAccessService; otherwise 404, exactly like an unknown id.
 * - TRANSPORT_VENDOR resources (SUP-3-BE): the supplier is a TRANSPORT supplier of the organisation and
 *   lies in the caller's `transport.view` scope (assignments included); otherwise 404.
 *   Other resource rows (hotels…) have no existence check yet.
 */
import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  type PermissionKey,
  RESOURCE_TYPE_MODULE,
  RESOURCE_TYPES,
  type ResourceType,
  scopeRank,
} from "@ghar/contracts";
import { can, canAccessRecord, type Principal, scopeFilter, scopeOf } from "../access/access-core";
import { InvalidInputException, PermissionDeniedException } from "../access/exceptions";
import { AuditService } from "../audit/audit.service";
import { CustomerAccessService } from "../customers/customer-access.service";
import { BookingAccessService } from "../bookings/booking-access.service";
import { EnquiryAccessService } from "../enquiries/enquiry-access.service";
import { PrismaService, type Tx } from "../db/prisma.service";
import { EmployeesService, type Meta } from "../employees/employees.service";
import type { AssignmentRole } from "../generated/prisma/client";

const moduleOf = (t: ResourceType) => RESOURCE_TYPE_MODULE[t];

export interface NewAssignment {
  resourceType: ResourceType;
  resourceId: string;
  employeeId: string;
  role: AssignmentRole;
  reason?: string | undefined;
}

@Injectable()
export class AssignmentsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(EmployeesService) private readonly employees: EmployeesService,
    @Inject(CustomerAccessService) private readonly customers: CustomerAccessService,
    @Inject(EnquiryAccessService) private readonly enquiries: EnquiryAccessService,
    @Inject(BookingAccessService) private readonly bookings: BookingAccessService,
  ) {}

  /** CUSTOMER resources: exists in the caller's organisation and inside the caller's `key` scope. */
  private async customerInScope(
    actor: Principal,
    customerId: string,
    key: "customers.assign" | "customers.view",
  ): Promise<boolean> {
    const c = await this.prisma.customer.findFirst({
      where: { id: customerId, organizationId: actor.organizationId },
      select: {
        id: true,
        organizationId: true,
        ownerId: true,
        createdById: true,
        departmentId: true,
      },
    });
    return c !== null && (await this.customers.canAccess(actor, key, c));
  }

  /** TRANSPORT_VENDOR resources: a TRANSPORT supplier of the organisation the caller sees (transport.view). */
  private async transportVendorVisible(actor: Principal, supplierId: string): Promise<boolean> {
    const v = await this.prisma.supplier.findFirst({
      where: { id: supplierId, organizationId: actor.organizationId, category: "TRANSPORT" },
      select: {
        id: true,
        organizationId: true,
        ownerId: true,
        createdById: true,
        departmentId: true,
      },
    });
    if (!v) return false;
    const assignees = await this.prisma.resourceAssignment.findMany({
      where: {
        organizationId: actor.organizationId,
        resourceType: "TRANSPORT_VENDOR",
        resourceId: supplierId,
        unassignedAt: null,
      },
      select: { employeeId: true },
    });
    return canAccessRecord(actor, "transport.view", {
      organizationId: v.organizationId,
      ownerId: v.ownerId,
      createdById: v.createdById,
      departmentId: v.departmentId,
      activeAssigneeIds: assignees.map((a) => a.employeeId),
    });
  }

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
    if (type === "CUSTOMER") return this.customerInScope(actor, resourceId, "customers.assign");
    if (type === "ENQUIRY") return this.enquiries.inScope(actor, "enquiries.assign", resourceId);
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

  /**
   * Who the caller may hand a resource to. Non-owners: never themselves; below "all" scope of
   * `<module>.assign`, only employees whose primary department is one of the caller's departments.
   * An out-of-scope target is reported exactly like an unknown one.
   */
  private assertAssigneeInReach(
    actor: Principal,
    type: ResourceType,
    assignee: { id: string; primaryDepartmentId: string | null },
  ): void {
    if (actor.isOwner) return;
    if (assignee.id === actor.employeeId) throw new ForbiddenException();
    if (scopeOf(actor, `${moduleOf(type)}.assign` as PermissionKey) === "all") return;
    if (
      assignee.primaryDepartmentId === null ||
      !actor.departmentIds.includes(assignee.primaryDepartmentId)
    ) {
      throw new InvalidInputException([
        {
          path: "employeeId",
          code: "invalid_assignee",
          message: "Unknown or deactivated employee",
        },
      ]);
    }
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

  async create(actor: Principal, input: NewAssignment, meta: Meta) {
    await this.prepare(actor, input);
    // Commit first, then read: a read through the main client cannot see the uncommitted row.
    const id = await this.prisma.$transaction((tx) => this.insert(tx, actor, input, meta));
    return this.view(id);
  }

  /**
   * Every check for a new assignment, without writing. Also used by customer access-request
   * approval (D-063), which then inserts inside its own transaction. Throws 403/404/400.
   */
  async prepare(actor: Principal, input: NewAssignment): Promise<void> {
    this.requireAssign(actor, input.resourceType);
    if (
      input.resourceType === "CUSTOMER" &&
      !(await this.customerInScope(actor, input.resourceId, "customers.assign"))
    )
      throw new NotFoundException();
    // ENQUIRY (CRM-4-BE): the enquiry exists in the organisation and lies in the caller's assign scope.
    if (
      input.resourceType === "ENQUIRY" &&
      !(await this.enquiries.inScope(actor, "enquiries.assign", input.resourceId))
    )
      throw new NotFoundException();
    // BOOKING (BOOK-001-BE): the booking exists in the organisation and lies in the caller's assign scope.
    if (
      input.resourceType === "BOOKING" &&
      !(await this.bookings.inScope(actor, "bookings.assign", input.resourceId))
    )
      throw new NotFoundException();
    if (
      input.resourceType === "TRANSPORT_VENDOR" &&
      !(await this.transportVendorVisible(actor, input.resourceId))
    )
      throw new NotFoundException();
    const assignee = await this.assertAssignee(
      actor.organizationId,
      input.employeeId,
      input.resourceType,
    );
    this.assertAssigneeInReach(actor, input.resourceType, assignee);
    if (input.resourceType !== "CUSTOMER") {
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
    }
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
  }

  /** Writes a prepared assignment and its audit row inside the caller's transaction; returns its id. */
  async insert(tx: Tx, actor: Principal, input: NewAssignment, meta: Meta): Promise<string> {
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
    const assignee = await this.assertAssignee(actor.organizationId, toEmployeeId, a.resourceType);
    this.assertAssigneeInReach(actor, a.resourceType, assignee);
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
      const assignee = await this.assertAssignee(actor.organizationId, input.toEmployeeId, t);
      this.assertAssigneeInReach(actor, t, assignee);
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
    // Only resource types whose module the caller may view: no hotel ids for a transport-only admin.
    const visible = RESOURCE_TYPES.filter(
      (t) =>
        can(actor, `${moduleOf(t)}.view` as PermissionKey) &&
        (!q.resourceType || t === q.resourceType),
    );
    if (visible.length === 0) return [];
    const rows = await this.prisma.resourceAssignment.findMany({
      where: {
        organizationId: actor.organizationId,
        employeeId: emp.id,
        resourceType: { in: visible },
        ...(q.includeEnded ? {} : { unassignedAt: null }),
      },
      include: { employee: { select: { name: true } } },
      orderBy: { assignedAt: "desc" },
    });
    return rows.map((a) => this.toView(a));
  }

  /**
   * Current assignees of one resource. Needs `<module>.view`, and the resource must be inside its
   * record scope: "all", or the caller is an assignee ("assigned"+), or an assignee's primary
   * department is one of the caller's ("department"). Otherwise 404, like an unknown resource.
   */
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
      include: { employee: { select: { name: true, primaryDepartmentId: true } } },
    });
    if (type === "CUSTOMER") {
      if (!(await this.customerInScope(actor, resourceId, "customers.view")))
        throw new NotFoundException();
      return rows.map((a) => this.toView(a));
    }
    if (type === "ENQUIRY") {
      if (!(await this.enquiries.inScope(actor, "enquiries.view", resourceId)))
        throw new NotFoundException();
      return rows.map((a) => this.toView(a));
    }
    const f = scopeFilter(actor, k);
    if (f.kind !== "all") {
      const inScope =
        f.kind === "restricted" &&
        rows.some(
          (a) =>
            (f.includeAssigned && a.employeeId === actor.employeeId) ||
            (a.employee.primaryDepartmentId !== null &&
              f.departmentIds.includes(a.employee.primaryDepartmentId)),
        );
      if (!inScope) throw new NotFoundException();
    }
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
