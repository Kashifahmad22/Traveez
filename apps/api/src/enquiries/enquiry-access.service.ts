/**
 * CRM-4-BE record scope for enquiries (D-072 (3); EMPLOYEE_ACCESS §4.3). Modelled on
 * CustomerAccessService: every enquiry read, write, search, count, lookup and timeline visibility
 * decision goes through this service. Scope is per key (`enquiries.view`, `.edit`, `.delete`,
 * `.assign`):
 *
 * - `own`: the caller owns or created the enquiry.
 * - `assigned`: also enquiries with an ACTIVE ResourceAssignment(ENQUIRY) to the caller.
 * - `department`: also enquiries whose departmentId is one of the caller's departments.
 * - `all`: every enquiry of the caller's organisation. Other organisations: never.
 *
 * Missing, foreign-organisation and out-of-scope enquiries produce the same NotFoundException.
 * Assignment never widens `own` by itself: it only adds the assigned enquiries to the caller's view.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { type PermissionKey, scopeRank } from "@ghar/contracts";
import { AssignmentLookupService } from "../access/assignment-lookup.service";
import { canAccessRecord, type Principal, scopeOf, scopeWhere } from "../access/access-core";
import { PrismaService } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";

/** The fields record scope is decided on. */
export interface EnquiryScopeFields {
  id: string;
  organizationId: string;
  ownerId: string;
  createdById: string;
  departmentId: string | null;
}

export const ENQUIRY_ROW_INCLUDE = {
  customer: {
    select: {
      id: true,
      displayName: true,
      archivedAt: true,
      phones: { where: { isPrimary: true }, select: { phoneE164: true }, take: 1 },
    },
  },
  owner: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.EnquiryInclude;

export type EnquiryRow = Prisma.EnquiryGetPayload<{ include: typeof ENQUIRY_ROW_INCLUDE }>;

@Injectable()
export class EnquiryAccessService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AssignmentLookupService) private readonly assignments: AssignmentLookupService,
  ) {}

  /** Organisation + record-scope filter for `key`. AND it with any caller filters (AC-03). */
  async listWhere(p: Principal, key: PermissionKey): Promise<Prisma.EnquiryWhereInput> {
    const s = scopeOf(p, key);
    const assigned =
      s !== undefined && s !== "all" && scopeRank(s) >= scopeRank("assigned")
        ? await this.assignments.assignedResourceIds(p, "ENQUIRY")
        : [];
    return scopeWhere(p, key, assigned) as Prisma.EnquiryWhereInput;
  }

  /** Record-level check for one enquiry (organisation first, then scope). */
  async canAccess(p: Principal, key: PermissionKey, e: EnquiryScopeFields): Promise<boolean> {
    if (e.organizationId !== p.organizationId) return false;
    const s = scopeOf(p, key);
    if (s === undefined) return false;
    const assignees =
      s !== "all" && scopeRank(s) >= scopeRank("assigned")
        ? await this.assignments.activeAssigneeIds(e.organizationId, "ENQUIRY", e.id)
        : [];
    return canAccessRecord(p, key, {
      organizationId: e.organizationId,
      ownerId: e.ownerId,
      createdById: e.createdById,
      departmentId: e.departmentId,
      activeAssigneeIds: assignees,
    });
  }

  /** Loads one enquiry the caller may act on with `key`; otherwise 404 (indistinguishable). */
  async loadScoped(p: Principal, key: PermissionKey, id: string): Promise<EnquiryRow> {
    const row = await this.prisma.enquiry.findFirst({
      where: { id, organizationId: p.organizationId },
      include: ENQUIRY_ROW_INCLUDE,
    });
    if (!row || !(await this.canAccess(p, key, row))) throw new NotFoundException();
    return row;
  }

  /** Whether one enquiry is inside the caller's `key` scope (no row returned). */
  async inScope(p: Principal, key: PermissionKey, id: string): Promise<boolean> {
    const row = await this.prisma.enquiry.findFirst({
      where: { id, organizationId: p.organizationId },
      select: {
        id: true,
        organizationId: true,
        ownerId: true,
        createdById: true,
        departmentId: true,
      },
    });
    return row !== null && (await this.canAccess(p, key, row));
  }

  /** The subset of `ids` inside the caller's `key` scope, in one query (timeline visibility). */
  async visibleIds(p: Principal, key: PermissionKey, ids: readonly string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.prisma.enquiry.findMany({
      where: { AND: [await this.listWhere(p, key), { id: { in: [...ids] } }] },
      select: { id: true },
    });
    return new Set(rows.map((r) => r.id));
  }
}
