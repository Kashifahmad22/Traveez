/**
 * Owner pickers for enquiries (CRM-4-BE; the enquiry twin of customers/owner-candidates.service.ts,
 * D-067). Lists only the employees the caller may hand an enquiry to (enquiry-owner-eligibility.ts),
 * with the minimum a picker needs: id, name and primary department name. Never the caller unless
 * they are the organisation owner; never the enquiry's current owner.
 */
import { Inject, Injectable } from "@nestjs/common";
import type { OwnerCandidate, OwnerCandidateQuery } from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { PrismaService } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { EnquiryAccessService } from "./enquiry-access.service";
import { eligibleEnquiryOwnerWhere } from "./enquiry-owner-eligibility";

export interface EnquiryOwnerCandidatePage {
  items: OwnerCandidate[];
  page: number;
  pageSize: number;
  total: number;
}

@Injectable()
export class EnquiryOwnerCandidatesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(EnquiryAccessService) private readonly access: EnquiryAccessService,
  ) {}

  /** New owners for this enquiry; 404 when it is outside the caller's enquiries.assign scope. */
  async forEnquiry(
    p: Principal,
    enquiryId: string,
    q: OwnerCandidateQuery,
  ): Promise<EnquiryOwnerCandidatePage> {
    const e = await this.access.loadScoped(p, "enquiries.assign", enquiryId);
    const excluded = p.isOwner ? [e.ownerId] : [e.ownerId, p.employeeId];
    return this.page(p, { id: { notIn: excluded } }, q);
  }

  /** Owners for a new enquiry (the caller is the default owner, so never listed). */
  async forCreate(p: Principal, q: OwnerCandidateQuery): Promise<EnquiryOwnerCandidatePage> {
    return this.page(p, { id: { not: p.employeeId } }, q);
  }

  private async page(
    p: Principal,
    exclude: Prisma.EmployeeWhereInput,
    q: OwnerCandidateQuery,
  ): Promise<EnquiryOwnerCandidatePage> {
    const where: Prisma.EmployeeWhereInput = {
      AND: [
        eligibleEnquiryOwnerWhere(p),
        exclude,
        ...(q.q !== undefined ? [{ name: { contains: q.q, mode: "insensitive" as const } }] : []),
      ],
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.employee.count({ where }),
      this.prisma.employee.findMany({
        where,
        select: { id: true, name: true, primaryDepartment: { select: { name: true } } },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map((r) => ({
        employeeId: r.id,
        name: r.name,
        departmentName: r.primaryDepartment?.name ?? null,
      })),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }
}
