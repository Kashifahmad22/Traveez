/**
 * CRM-6 assignment history (D-083): who owned one customer or enquiry, and who it was shared with, over
 * time. Owner periods start at the creation and at every *_OWNER_CHANGED audit row (single transfers
 * and handovers); assignment periods are the ResourceAssignment rows of the record, ended ones included.
 * Newest first; for the same start an owner period comes before an assignment.
 *
 * Scope: the record must be inside the caller's view scope (customers.view / enquiries.view), otherwise
 * the standard 404. Names of inactive employees are shown (the history is a record of who held it).
 */
import { Inject, Injectable } from "@nestjs/common";
import {
  assignmentHistorySchema,
  type AssignmentHistory,
  type AssignmentHistoryItem,
} from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { CustomerAccessService } from "../customers/customer-access.service";
import { EnquiryAccessService } from "../enquiries/enquiry-access.service";
import { PrismaService } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";

type EmployeeRef = AssignmentHistoryItem["employee"];

/** What a history is read for: the record and the audit action of its owner changes. */
interface Subject {
  resourceType: "CUSTOMER" | "ENQUIRY";
  entityType: "Customer" | "Enquiry";
  ownerChangeAction: "CUSTOMER_OWNER_CHANGED" | "ENQUIRY_OWNER_CHANGED";
  id: string;
  createdAt: Date;
  ownerId: string;
}

interface OwnerChange {
  at: Date;
  actorUserId: string | null;
  fromOwnerId: string;
  toOwnerId: string;
  reason: string | null;
}

/** The `ownerId` of an audit snapshot, or null when the snapshot does not carry one. */
function ownerIdOf(snapshot: Prisma.JsonValue | null): string | null {
  if (snapshot === null || typeof snapshot !== "object" || Array.isArray(snapshot)) return null;
  const id = (snapshot as Record<string, unknown>).ownerId;
  return typeof id === "string" ? id : null;
}

@Injectable()
export class AssignmentHistoryService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CustomerAccessService) private readonly customers: CustomerAccessService,
    @Inject(EnquiryAccessService) private readonly enquiries: EnquiryAccessService,
  ) {}

  /** GET /customers/:id/assignment-history (customers.view). */
  async forCustomer(p: Principal, id: string): Promise<AssignmentHistory> {
    const row = await this.customers.loadScoped(p, "customers.view", id);
    return this.build(p, {
      resourceType: "CUSTOMER",
      entityType: "Customer",
      ownerChangeAction: "CUSTOMER_OWNER_CHANGED",
      id: row.id,
      createdAt: row.createdAt,
      ownerId: row.ownerId,
    });
  }

  /** GET /enquiries/:id/assignment-history (enquiries.view). */
  async forEnquiry(p: Principal, id: string): Promise<AssignmentHistory> {
    const row = await this.enquiries.loadScoped(p, "enquiries.view", id);
    return this.build(p, {
      resourceType: "ENQUIRY",
      entityType: "Enquiry",
      ownerChangeAction: "ENQUIRY_OWNER_CHANGED",
      id: row.id,
      createdAt: row.createdAt,
      ownerId: row.ownerId,
    });
  }

  private async build(p: Principal, subject: Subject): Promise<AssignmentHistory> {
    const organizationId = p.organizationId;
    const [changes, assignments] = await Promise.all([
      this.prisma.auditLog.findMany({
        where: {
          organizationId,
          entityType: subject.entityType,
          entityId: subject.id,
          action: subject.ownerChangeAction,
        },
        orderBy: [{ at: "asc" }, { id: "asc" }],
        select: { at: true, actorUserId: true, before: true, after: true, reason: true },
      }),
      this.prisma.resourceAssignment.findMany({
        where: { organizationId, resourceType: subject.resourceType, resourceId: subject.id },
        select: {
          role: true,
          employeeId: true,
          assignedById: true,
          assignedAt: true,
          unassignedAt: true,
          reason: true,
        },
      }),
    ]);

    const ownerChanges: OwnerChange[] = [];
    for (const c of changes) {
      const fromOwnerId = ownerIdOf(c.before);
      const toOwnerId = ownerIdOf(c.after);
      if (fromOwnerId === null || toOwnerId === null) continue;
      ownerChanges.push({
        at: c.at,
        actorUserId: c.actorUserId,
        fromOwnerId,
        toOwnerId,
        reason: c.reason,
      });
    }
    // The first change tells who owned the record before any change; without changes, the current owner.
    const initialOwnerId = ownerChanges[0]?.fromOwnerId ?? subject.ownerId;

    const actorUserIds = ownerChanges.flatMap((c) => (c.actorUserId ? [c.actorUserId] : []));
    const employeeIds = [
      initialOwnerId,
      subject.ownerId,
      ...ownerChanges.map((c) => c.toOwnerId),
      ...assignments.flatMap((a) => [a.employeeId, a.assignedById]),
    ];
    const employees = await this.prisma.employee.findMany({
      where: {
        organizationId,
        OR: [
          { id: { in: [...new Set(employeeIds)] } },
          { userId: { in: [...new Set(actorUserIds)] } },
        ],
      },
      select: { id: true, userId: true, name: true },
    });
    const byId = new Map(employees.map((e) => [e.id, e] as const));
    const byUserId = new Map(employees.map((e) => [e.userId, e] as const));
    const refOf = (id: string): EmployeeRef => {
      const e = byId.get(id);
      if (!e) throw new Error(`employee ${id} of organisation ${organizationId} not found`);
      return { employeeId: e.id, name: e.name };
    };
    const changedByUser = (userId: string | null): EmployeeRef | null => {
      const e = userId === null ? undefined : byUserId.get(userId);
      return e ? { employeeId: e.id, name: e.name } : null;
    };

    const items: { item: AssignmentHistoryItem; start: number }[] = [];
    // Owner periods: each one runs until the next change (the current one stays open).
    let from = subject.createdAt;
    let owner = initialOwnerId;
    let changedBy: EmployeeRef | null = null;
    let reason: string | null = null;
    for (const c of ownerChanges) {
      items.push(ownerItem(owner, from, c.at, changedBy, reason, refOf));
      from = c.at;
      owner = c.toOwnerId;
      changedBy = changedByUser(c.actorUserId);
      reason = c.reason;
    }
    items.push(ownerItem(owner, from, null, changedBy, reason, refOf));

    for (const a of assignments) {
      items.push({
        start: a.assignedAt.getTime(),
        item: {
          kind: "ASSIGNMENT",
          role: a.role,
          employee: refOf(a.employeeId),
          from: a.assignedAt.toISOString(),
          to: a.unassignedAt === null ? null : a.unassignedAt.toISOString(),
          changedBy: refOf(a.assignedById),
          reason: a.reason,
        },
      });
    }

    items.sort(
      (x, y) =>
        y.start - x.start || Number(x.item.kind !== "OWNER") - Number(y.item.kind !== "OWNER"),
    );
    return assignmentHistorySchema.parse({ items: items.map((i) => i.item) });
  }
}

function ownerItem(
  employeeId: string,
  from: Date,
  to: Date | null,
  changedBy: EmployeeRef | null,
  reason: string | null,
  refOf: (id: string) => EmployeeRef,
): { item: AssignmentHistoryItem; start: number } {
  return {
    start: from.getTime(),
    item: {
      kind: "OWNER",
      role: null,
      employee: refOf(employeeId),
      from: from.toISOString(),
      to: to === null ? null : to.toISOString(),
      changedBy,
      reason,
    },
  };
}
