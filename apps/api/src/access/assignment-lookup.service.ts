import { Inject, Injectable } from "@nestjs/common";
import type { ResourceType } from "@ghar/contracts";
import { PrismaService } from "../db/prisma.service";
import type { Principal } from "./access-core";

/**
 * Database lookups that feed the "assigned" scope (orchestrator-owned).
 * Only ACTIVE assignments (unassignedAt IS NULL) in the caller's organisation count.
 * Repositories pass these into scopeWhere()/canAccessRecord(); an assignment never grants module
 * access by itself: the module permission is checked first by the guard and access core.
 */
@Injectable()
export class AssignmentLookupService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Resource ids of `type` actively assigned to the principal (for list scoping). */
  async assignedResourceIds(p: Principal, type: ResourceType): Promise<string[]> {
    const rows = await this.prisma.resourceAssignment.findMany({
      where: {
        organizationId: p.organizationId,
        resourceType: type,
        employeeId: p.employeeId,
        unassignedAt: null,
      },
      select: { resourceId: true },
    });
    return [...new Set(rows.map((r) => r.resourceId))];
  }

  /** Employees actively assigned to one resource (for single-record checks). */
  async activeAssigneeIds(
    organizationId: string,
    type: ResourceType,
    resourceId: string,
  ): Promise<string[]> {
    const rows = await this.prisma.resourceAssignment.findMany({
      where: { organizationId, resourceType: type, resourceId, unassignedAt: null },
      select: { employeeId: true },
    });
    return rows.map((r) => r.employeeId);
  }
}
