/**
 * Interactions of a customer (CRM-3-BE, D-070 (4)). Listing needs crm.view, logging crm.create, both
 * on top of the customer's customers.view record scope. Interactions are immutable: there is no
 * update or delete path (the database refuses them too). Audit rows and events carry ids and codes,
 * never the summary.
 */
import { Inject, Injectable } from "@nestjs/common";
import {
  encodeTimelineCursor,
  type CreateInteractionRequest,
  type Interaction,
  type TimelineQuery,
} from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { ActivityWriter } from "../activity/activity-writer";
import { AuditService } from "../audit/audit.service";
import { CustomerAccessService } from "../customers/customer-access.service";
import { PrismaService } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import {
  assertNotFutureInstant,
  keysetOf,
  lockCustomerActive,
  scopedCustomer,
  type CrmMeta,
} from "./crm-common";

const LOGGED_BY = { loggedBy: { select: { id: true, name: true } } } as const;
type InteractionWithLogger = Prisma.InteractionGetPayload<{ include: typeof LOGGED_BY }>;

/** Strict view (interactionSchema). */
export function interactionView(row: InteractionWithLogger): Interaction {
  return {
    id: row.id,
    customerId: row.customerId,
    channel: row.channel,
    direction: row.direction,
    summary: row.summary,
    occurredAt: row.occurredAt.toISOString(),
    employee: { employeeId: row.loggedBy.id, name: row.loggedBy.name },
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class InteractionsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CustomerAccessService) private readonly access: CustomerAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ActivityWriter) private readonly activity: ActivityWriter,
  ) {}

  /** Order occurredAt desc, id desc. Keyset cursor; a full page plus a next cursor when more exist. */
  async list(
    p: Principal,
    customerId: string,
    q: TimelineQuery,
  ): Promise<{ items: Interaction[]; nextCursor: string | null }> {
    const cust = await scopedCustomer(this.access, p, customerId);
    const after = keysetOf(q.cursor);
    const afterWhere: Prisma.InteractionWhereInput =
      after === null
        ? {}
        : {
            OR: [
              { occurredAt: { lt: new Date(after.occurredAt) } },
              { occurredAt: new Date(after.occurredAt), id: { lt: after.id } },
            ],
          };
    const rows = await this.prisma.interaction.findMany({
      where: { AND: [{ organizationId: p.organizationId, customerId: cust.id }, afterWhere] },
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
      take: q.limit + 1,
      include: LOGGED_BY,
    });
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    const nextCursor =
      rows.length > q.limit && last
        ? encodeTimelineCursor({ occurredAt: last.occurredAt.toISOString(), id: last.id })
        : null;
    return { items: page.map(interactionView), nextCursor };
  }

  async create(
    p: Principal,
    customerId: string,
    b: CreateInteractionRequest,
    meta: CrmMeta,
  ): Promise<Interaction> {
    const cust = await scopedCustomer(this.access, p, customerId);
    assertNotFutureInstant(b.occurredAt, "occurredAt");
    const row = await this.prisma.$transaction(async (tx) => {
      await lockCustomerActive(tx, p.organizationId, cust.id);
      const created = await tx.interaction.create({
        data: {
          organizationId: p.organizationId,
          customerId: cust.id,
          channel: b.channel,
          direction: b.direction,
          summary: b.summary,
          occurredAt: new Date(b.occurredAt),
          loggedById: p.employeeId,
        },
        include: LOGGED_BY,
      });
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "INTERACTION_LOGGED",
        entityType: "Interaction",
        entityId: created.id,
        after: { customerId: cust.id, channel: b.channel, direction: b.direction },
      });
      await this.activity.record(tx, {
        organizationId: p.organizationId,
        customerId: cust.id,
        actorId: p.employeeId,
        type: "interaction.logged",
        payload: { interactionId: created.id, channel: b.channel, direction: b.direction },
      });
      return created;
    });
    return interactionView(row);
  }
}
