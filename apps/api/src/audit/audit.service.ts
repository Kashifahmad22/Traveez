import { Injectable } from "@nestjs/common";
import type { Prisma } from "../generated/prisma/client";
import type { Tx } from "../db/prisma.service";

export interface AuditEntry {
  organizationId: string;
  actorUserId: string | null;
  actorIp?: string | undefined;
  action: string;
  entityType: string;
  entityId?: string | undefined;
  before?: Prisma.InputJsonValue | undefined;
  after?: Prisma.InputJsonValue | undefined;
  reason?: string | undefined;
  requestId?: string | undefined;
}

/**
 * Writes audit rows INSIDE the caller's transaction, so the business change and its audit record
 * commit or roll back together. The table is append-only (database trigger).
 */
@Injectable()
export class AuditService {
  async record(tx: Tx, e: AuditEntry): Promise<void> {
    await tx.auditLog.create({
      data: {
        organizationId: e.organizationId,
        actorUserId: e.actorUserId,
        action: e.action,
        entityType: e.entityType,
        ...(e.actorIp !== undefined ? { actorIp: e.actorIp } : {}),
        ...(e.entityId !== undefined ? { entityId: e.entityId } : {}),
        ...(e.before !== undefined ? { before: e.before } : {}),
        ...(e.after !== undefined ? { after: e.after } : {}),
        ...(e.reason !== undefined ? { reason: e.reason } : {}),
        ...(e.requestId !== undefined ? { requestId: e.requestId } : {}),
      },
    });
  }
}
