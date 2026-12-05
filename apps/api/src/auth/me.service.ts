import { Inject, Injectable } from "@nestjs/common";
import { type CurrentUser, currentUserSchema } from "@ghar/contracts";
import { PrismaService } from "../db/prisma.service";
import type { Principal } from "../access/access-core";

/** Builds the GET /me response. Parsed with the strict contract schema before it leaves the server. */
@Injectable()
export class MeService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async build(
    p: Principal,
    name: string,
    email: string,
    sessionExpiresAt: Date,
  ): Promise<CurrentUser> {
    const memberships = await this.prisma.departmentMembership.findMany({
      where: { employeeId: p.employeeId, organizationId: p.organizationId },
      select: { departmentId: true, isPrimary: true, department: { select: { name: true } } },
      orderBy: { isPrimary: "desc" },
    });
    const primary = memberships.find((m) => m.isPrimary);
    return currentUserSchema.parse({
      userId: p.userId,
      employeeId: p.employeeId,
      name,
      email,
      status: "ACTIVE",
      isOwner: p.isOwner,
      primaryDepartment: primary
        ? { id: primary.departmentId, name: primary.department.name }
        : null,
      departments: memberships.map((m) => ({
        departmentId: m.departmentId,
        departmentName: m.department.name,
        isPrimary: m.isPrimary,
      })),
      permissions: [...p.grants].map(([key, scope]) => ({ key, scope })),
      sensitive: [...p.sensitive],
      maxDiscountBps: p.maxDiscountBps,
      permissionsVersion: p.permissionsVersion,
      sessionExpiresAt: sessionExpiresAt.toISOString(),
    });
  }
}
