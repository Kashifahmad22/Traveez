import { Inject, Injectable } from "@nestjs/common";
import type { PermissionKey, Scope, SensitivePermission } from "@ghar/contracts";
import { PrismaService } from "../db/prisma.service";
import type { Principal } from "./access-core";

/** Authenticated request context: the principal plus the session it came from. */
export interface RequestAuth {
  principal: Principal;
  sessionId: string;
  sessionTokenHash: string;
  email: string;
  name: string;
}

/**
 * Builds the Principal from the database for every request (no cache): grant changes, revocations
 * and deactivations take effect on the very next request (AC-19, AC-20).
 */
@Injectable()
export class PrincipalService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Returns null if the user is not ACTIVE or has no employee record. */
  async load(userId: string): Promise<Omit<RequestAuth, "sessionId" | "sessionTokenHash"> | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        status: true,
        organizationId: true,
        permissionsVersion: true,
        ownedOrganization: { select: { id: true } },
        employee: {
          select: {
            id: true,
            name: true,
            maxDiscountBps: true,
            memberships: { select: { departmentId: true } },
            permissions: { select: { module: true, action: true, scope: true } },
            sensitivePermissions: { select: { permission: true } },
          },
        },
      },
    });
    if (!user || user.status !== "ACTIVE" || !user.employee) return null;
    const e = user.employee;
    const principal: Principal = {
      userId: user.id,
      employeeId: e.id,
      organizationId: user.organizationId,
      isOwner: user.ownedOrganization?.id === user.organizationId,
      departmentIds: e.memberships.map((m) => m.departmentId),
      grants: new Map(
        e.permissions.map((g) => [`${g.module}.${g.action}` as PermissionKey, g.scope as Scope]),
      ),
      sensitive: new Set(
        e.sensitivePermissions.map((s) => `sensitive.${s.permission}` as SensitivePermission),
      ),
      maxDiscountBps: e.maxDiscountBps,
      permissionsVersion: user.permissionsVersion,
    };
    return { principal, email: user.email, name: e.name };
  }
}

/**
 * Second factor is mandatory for the owner and for anyone holding a sensitive.* key or the
 * employees.edit permission (SYSTEM_ARCHITECTURE §6): this covers admins and accounts staff.
 */
export function requiresSecondFactor(p: Principal): boolean {
  return p.isOwner || p.sensitive.size > 0 || p.grants.has("employees.edit");
}
