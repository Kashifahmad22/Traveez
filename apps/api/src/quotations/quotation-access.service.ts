/**
 * Record scope for quotations (QUO-001-BE, D-076; EMPLOYEE_ACCESS §4.3). Scope is per key
 * (`quotations.view`, `.edit`, `.approve`): `own` = the caller owns or created the quotation, `department`
 * adds the caller's departments, `all` is every quotation of the organisation. There is no quotation
 * assignment kind yet, so `assigned` behaves as `own`. In addition the caller must see the enquiry of
 * the quotation under `enquiries.view`. Missing, foreign-organisation and out-of-scope quotations (or
 * invisible enquiries) produce the same NotFoundException.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { PermissionKey } from "@ghar/contracts";
import { canAccessRecord, type Principal, scopeWhere } from "../access/access-core";
import { PrismaService } from "../db/prisma.service";
import { EnquiryAccessService } from "../enquiries/enquiry-access.service";
import type { Prisma } from "../generated/prisma/client";
import { QUOTATION_CORE_INCLUDE, type QuotationCoreRow } from "./quotation-views";

export interface QuotationScopeFields {
  organizationId: string;
  ownerId: string;
  createdById: string;
  departmentId: string | null;
}

@Injectable()
export class QuotationAccessService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(EnquiryAccessService) private readonly enquiries: EnquiryAccessService,
  ) {}

  /** Organisation + record-scope filter for the list (quotations.view). */
  listWhere(p: Principal): Prisma.QuotationWhereInput {
    return scopeWhere(p, "quotations.view") as Prisma.QuotationWhereInput;
  }

  /** Record-level check for one quotation (organisation first, then scope). */
  canAccess(p: Principal, key: PermissionKey, r: QuotationScopeFields): boolean {
    return canAccessRecord(p, key, {
      organizationId: r.organizationId,
      ownerId: r.ownerId,
      createdById: r.createdById,
      departmentId: r.departmentId,
      activeAssigneeIds: [],
    });
  }

  /**
   * Loads one quotation the caller may act on with `key`, and whose enquiry the caller sees under
   * enquiries.view. Anything else: 404 (indistinguishable).
   */
  async loadScoped(p: Principal, key: PermissionKey, id: string): Promise<QuotationCoreRow> {
    const row = await this.prisma.quotation.findFirst({
      where: { id, organizationId: p.organizationId },
      include: QUOTATION_CORE_INCLUDE,
    });
    if (!row || !this.canAccess(p, key, row)) throw new NotFoundException();
    if (!(await this.enquiries.inScope(p, "enquiries.view", row.enquiryId))) {
      throw new NotFoundException();
    }
    return row;
  }
}
