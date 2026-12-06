/**
 * CRM-1 record scope for customers (orchestrator-owned; EMPLOYEE_ACCESS §4.3, §8). Every customer
 * read, write, search, count and lookup goes through this service: nothing else builds a customer
 * `where` or decides whether a customer is visible.
 *
 * - `own`: the caller owns or created the customer.
 * - `assigned`: also customers with an ACTIVE ResourceAssignment(CUSTOMER) to the caller
 *   (e.g. granted by an approved access request, D-063).
 * - `department`: also customers whose departmentId is one of the caller's departments.
 * - `all`: every customer of the caller's organisation. Other organisations: never.
 * Missing, foreign and out-of-scope customers all produce the same NotFoundException.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { type PermissionKey, scopeRank } from "@ghar/contracts";
import { AssignmentLookupService } from "../access/assignment-lookup.service";
import { canAccessRecord, type Principal, scopeOf, scopeWhere } from "../access/access-core";
import { PrismaService } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";

/** The fields record scope is decided on. */
export interface CustomerScopeFields {
  id: string;
  organizationId: string;
  ownerId: string;
  createdById: string;
  departmentId: string | null;
}

export const CUSTOMER_ROW_INCLUDE = {
  phones: {
    orderBy: [{ isPrimary: { sort: "desc", nulls: "last" } }, { position: "asc" }],
  },
  owner: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.CustomerInclude;

export type CustomerRow = Prisma.CustomerGetPayload<{ include: typeof CUSTOMER_ROW_INCLUDE }>;

@Injectable()
export class CustomerAccessService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AssignmentLookupService) private readonly assignments: AssignmentLookupService,
  ) {}

  /** Organisation + record-scope filter for `key`. AND it with any caller filters (AC-03). */
  async listWhere(p: Principal, key: PermissionKey): Promise<Prisma.CustomerWhereInput> {
    const s = scopeOf(p, key);
    const assigned =
      s !== undefined && s !== "all" && scopeRank(s) >= scopeRank("assigned")
        ? await this.assignments.assignedResourceIds(p, "CUSTOMER")
        : [];
    return scopeWhere(p, key, assigned) as Prisma.CustomerWhereInput;
  }

  /** Record-level check for one customer (organisation first, then scope). */
  async canAccess(p: Principal, key: PermissionKey, c: CustomerScopeFields): Promise<boolean> {
    if (c.organizationId !== p.organizationId) return false;
    const s = scopeOf(p, key);
    if (s === undefined) return false;
    const assignees =
      s !== "all" && scopeRank(s) >= scopeRank("assigned")
        ? await this.assignments.activeAssigneeIds(c.organizationId, "CUSTOMER", c.id)
        : [];
    return canAccessRecord(p, key, {
      organizationId: c.organizationId,
      ownerId: c.ownerId,
      createdById: c.createdById,
      departmentId: c.departmentId,
      activeAssigneeIds: assignees,
    });
  }

  /** Loads one customer the caller may act on with `key`; otherwise 404 (indistinguishable). */
  async loadScoped(p: Principal, key: PermissionKey, id: string): Promise<CustomerRow> {
    const row = await this.prisma.customer.findFirst({
      where: { id, organizationId: p.organizationId },
      include: CUSTOMER_ROW_INCLUDE,
    });
    if (!row || !(await this.canAccess(p, key, row))) throw new NotFoundException();
    return row;
  }

  /**
   * Whether an assignment would make customers visible to `p`: `customers.view` at scope
   * `assigned` or wider (an assignment does not widen `own`, D-063).
   */
  viewScopeAllowsAssignment(p: Principal): boolean {
    const s = scopeOf(p, "customers.view");
    return s !== undefined && scopeRank(s) >= scopeRank("assigned");
  }
}
