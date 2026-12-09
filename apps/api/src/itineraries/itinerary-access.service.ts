/**
 * Record scope for itineraries (ENG-2-BE, D-075; EMPLOYEE_ACCESS §4.3). Every itinerary read, write
 * and list decision goes through this service. Scope is per key (`itineraries.view`, `.edit`,
 * `.delete`):
 *
 * - `own`: the caller owns or created the itinerary. `assigned` adds ACTIVE ResourceAssignment(ITINERARY)
 *   rows, `department` adds the caller's departments, `all` is every itinerary of the organisation.
 * - In addition the caller must see the parent enquiry under `enquiries.view` (EnquiryAccessService).
 *
 * Missing, foreign-organisation and out-of-scope itineraries (or invisible enquiries) produce the same
 * NotFoundException.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { type PermissionKey, scopeRank } from "@ghar/contracts";
import { AssignmentLookupService } from "../access/assignment-lookup.service";
import { canAccessRecord, type Principal, scopeOf, scopeWhere } from "../access/access-core";
import { PrismaService } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { EnquiryAccessService } from "../enquiries/enquiry-access.service";
import { ITINERARY_DETAIL_INCLUDE, type ItineraryDetailRow } from "./itinerary-views";

/** The fields record scope is decided on. */
export interface ItineraryScopeFields {
  id: string;
  organizationId: string;
  ownerId: string;
  createdById: string;
  departmentId: string | null;
}

@Injectable()
export class ItineraryAccessService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AssignmentLookupService) private readonly assignments: AssignmentLookupService,
    @Inject(EnquiryAccessService) private readonly enquiries: EnquiryAccessService,
  ) {}

  /** Organisation + record-scope filter for `key`. AND it with any caller filters. */
  async listWhere(p: Principal, key: PermissionKey): Promise<Prisma.ItineraryWhereInput> {
    const s = scopeOf(p, key);
    const assigned =
      s !== undefined && s !== "all" && scopeRank(s) >= scopeRank("assigned")
        ? await this.assignments.assignedResourceIds(p, "ITINERARY")
        : [];
    return scopeWhere(p, key, assigned) as Prisma.ItineraryWhereInput;
  }

  /** Record-level check for one itinerary (organisation first, then scope). */
  async canAccess(p: Principal, key: PermissionKey, r: ItineraryScopeFields): Promise<boolean> {
    if (r.organizationId !== p.organizationId) return false;
    const s = scopeOf(p, key);
    if (s === undefined) return false;
    const assignees =
      s !== "all" && scopeRank(s) >= scopeRank("assigned")
        ? await this.assignments.activeAssigneeIds(r.organizationId, "ITINERARY", r.id)
        : [];
    return canAccessRecord(p, key, {
      organizationId: r.organizationId,
      ownerId: r.ownerId,
      createdById: r.createdById,
      departmentId: r.departmentId,
      activeAssigneeIds: assignees,
    });
  }

  /**
   * Loads one itinerary the caller may act on with `key`, and whose enquiry the caller sees under
   * enquiries.view. Anything else: 404 (indistinguishable).
   */
  async loadScoped(p: Principal, key: PermissionKey, id: string): Promise<ItineraryDetailRow> {
    const row = await this.prisma.itinerary.findFirst({
      where: { id, organizationId: p.organizationId },
      include: ITINERARY_DETAIL_INCLUDE,
    });
    if (!row || !(await this.canAccess(p, key, row))) throw new NotFoundException();
    if (!(await this.enquiries.inScope(p, "enquiries.view", row.enquiryId))) {
      throw new NotFoundException();
    }
    return row;
  }
}
