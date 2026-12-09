/**
 * Record scope for bookings (BOOK-001-BE, D-078; EMPLOYEE_ACCESS §4). A booking is a scoped record: owner =
 * the quotation's owner, created by = the converting employee, department = the quotation's department,
 * assignees = active BOOKING assignments. Every route also needs the enquiry under enquiries.view.
 * Missing, foreign-organisation and out-of-scope bookings produce the same NotFoundException.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { scopeRank, type PermissionKey } from "@ghar/contracts";
import { canAccessRecord, type Principal, scopeOf, scopeWhere } from "../access/access-core";
import { AssignmentLookupService } from "../access/assignment-lookup.service";
import { PrismaService } from "../db/prisma.service";
import { EnquiryAccessService } from "../enquiries/enquiry-access.service";
import type { Prisma } from "../generated/prisma/client";
import { BOOKING_INCLUDE, type BookingRow } from "./booking-views";

export interface BookingScopeFields {
  id: string;
  organizationId: string;
  ownerId: string;
  createdById: string;
  departmentId: string | null;
}

@Injectable()
export class BookingAccessService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AssignmentLookupService) private readonly assignments: AssignmentLookupService,
    @Inject(EnquiryAccessService) private readonly enquiries: EnquiryAccessService,
  ) {}

  /** Organisation + record-scope filter for the list (bookings.view). */
  async listWhere(p: Principal, key: PermissionKey): Promise<Prisma.BookingWhereInput> {
    const s = scopeOf(p, key);
    const assigned =
      s !== undefined && s !== "all" && scopeRank(s) >= scopeRank("assigned")
        ? await this.assignments.assignedResourceIds(p, "BOOKING")
        : [];
    return scopeWhere(p, key, assigned) as Prisma.BookingWhereInput;
  }

  /** Record-level check for one booking (organisation first, then scope). */
  async canAccess(p: Principal, key: PermissionKey, b: BookingScopeFields): Promise<boolean> {
    if (b.organizationId !== p.organizationId) return false;
    const s = scopeOf(p, key);
    if (s === undefined) return false;
    const assignees =
      s !== "all" && scopeRank(s) >= scopeRank("assigned")
        ? await this.assignments.activeAssigneeIds(b.organizationId, "BOOKING", b.id)
        : [];
    return canAccessRecord(p, key, {
      organizationId: b.organizationId,
      ownerId: b.ownerId,
      createdById: b.createdById,
      departmentId: b.departmentId,
      activeAssigneeIds: assignees,
    });
  }

  /**
   * Loads one booking the caller may act on with `key`, and whose enquiry the caller sees under
   * enquiries.view. Anything else: 404 (indistinguishable).
   */
  async loadScoped(p: Principal, key: PermissionKey, id: string): Promise<BookingRow> {
    const row = await this.prisma.booking.findFirst({
      where: { id, organizationId: p.organizationId },
      include: BOOKING_INCLUDE,
    });
    if (!row || !(await this.canAccess(p, key, row))) throw new NotFoundException();
    if (!(await this.enquiries.inScope(p, "enquiries.view", row.enquiryId))) {
      throw new NotFoundException();
    }
    return row;
  }

  /** Whether one booking is inside the caller's `key` scope (no row returned; 404 callers check it). */
  async inScope(p: Principal, key: PermissionKey, id: string): Promise<boolean> {
    const row = await this.prisma.booking.findFirst({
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
}
