/**
 * Owner pickers without employees.view (G2, D-067; orchestrator-owned). Lists only the employees the
 * caller may hand a customer to (owner-eligibility.ts), with the minimum the picker needs: id, name and
 * primary department name. Never the caller unless they are the organisation owner (D-050: no
 * self-transfer); never the customer's current owner.
 */
import { Inject, Injectable } from "@nestjs/common";
import type { OwnerCandidate, OwnerCandidateQuery } from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { PrismaService } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { CustomerAccessService } from "./customer-access.service";
import { eligibleOwnerWhere } from "./owner-eligibility";

export interface OwnerCandidatePage {
  items: OwnerCandidate[];
  page: number;
  pageSize: number;
  total: number;
}

@Injectable()
export class OwnerCandidatesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CustomerAccessService) private readonly access: CustomerAccessService,
  ) {}

  /** New owners for this customer; 404 when it is outside the caller's customers.assign scope. */
  async forCustomer(
    p: Principal,
    customerId: string,
    q: OwnerCandidateQuery,
  ): Promise<OwnerCandidatePage> {
    const c = await this.access.loadScoped(p, "customers.assign", customerId);
    const excluded = p.isOwner ? [c.ownerId] : [c.ownerId, p.employeeId];
    return this.page(p, { id: { notIn: excluded } }, q);
  }

  /** Owners for a new customer (the caller is the default owner, so never listed). */
  async forCreate(p: Principal, q: OwnerCandidateQuery): Promise<OwnerCandidatePage> {
    return this.page(p, { id: { not: p.employeeId } }, q);
  }

  private async page(
    p: Principal,
    exclude: Prisma.EmployeeWhereInput,
    q: OwnerCandidateQuery,
  ): Promise<OwnerCandidatePage> {
    const where: Prisma.EmployeeWhereInput = {
      AND: [
        eligibleOwnerWhere(p),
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
