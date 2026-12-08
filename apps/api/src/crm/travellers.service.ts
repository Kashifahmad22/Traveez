/**
 * Travellers of a customer (CRM-3-BE, D-070 (2)). Reads need customers.view, writes customers.edit,
 * both within the customer's record scope. Each write runs in one transaction with its audit row and
 * its ActivityEvent. Audit rows carry ids and changed field NAMES only, never names or dates.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { CreateTravellerRequest, Traveller, UpdateTravellerRequest } from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { VersionConflictException } from "../access/exceptions";
import { ActivityWriter } from "../activity/activity-writer";
import { AuditService } from "../audit/audit.service";
import { CustomerAccessService } from "../customers/customer-access.service";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { Prisma, Traveller as TravellerRow } from "../generated/prisma/client";
import {
  assertNotFutureDate,
  crmBusinessRule,
  lockCustomerActive,
  scopedCustomer,
  travellerLimitError,
  type CrmMeta,
} from "./crm-common";

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const dayStart = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** Strict view (travellerSchema). `canEdit`: the caller holds customers.edit on this customer. */
export function travellerView(t: TravellerRow, canEdit: boolean): Traveller {
  const archived = t.archivedAt !== null;
  const allowedActions: Traveller["allowedActions"] = [];
  if (canEdit && !archived) allowedActions.push("edit", "archive");
  if (canEdit && archived) allowedActions.push("restore");
  return {
    id: t.id,
    customerId: t.customerId,
    name: t.name,
    relation: t.relationship,
    dob: t.dob === null ? null : isoDay(t.dob),
    gender: t.gender,
    nationality: t.nationality,
    archived,
    version: t.version,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    allowedActions,
  };
}

/** The 51st active traveller is refused; the count runs under the customer lock. */
async function assertUnderLimit(tx: Tx, organizationId: string, customerId: string): Promise<void> {
  const active = await tx.traveller.count({
    where: { organizationId, customerId, archivedAt: null },
  });
  if (active >= 50) throw travellerLimitError();
}

@Injectable()
export class TravellersService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CustomerAccessService) private readonly access: CustomerAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ActivityWriter) private readonly activity: ActivityWriter,
  ) {}

  /** All travellers of the customer (a family list, not paged). Archived ones on request. */
  async list(p: Principal, customerId: string, includeArchived: boolean): Promise<Traveller[]> {
    const cust = await scopedCustomer(this.access, p, customerId);
    const canEdit = await this.access.canAccess(p, "customers.edit", cust);
    const rows = await this.prisma.traveller.findMany({
      where: {
        organizationId: p.organizationId,
        customerId: cust.id,
        ...(includeArchived ? {} : { archivedAt: null }),
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return rows.map((r) => travellerView(r, canEdit));
  }

  async create(
    p: Principal,
    customerId: string,
    b: CreateTravellerRequest,
    meta: CrmMeta,
  ): Promise<Traveller> {
    const cust = await scopedCustomer(this.access, p, customerId, "customers.edit");
    assertNotFutureDate(b.dob, "dob");
    const row = await this.prisma.$transaction(async (tx) => {
      await lockCustomerActive(tx, p.organizationId, cust.id);
      await assertUnderLimit(tx, p.organizationId, cust.id);
      const created = await tx.traveller.create({
        data: {
          organizationId: p.organizationId,
          customerId: cust.id,
          name: b.name,
          relationship: b.relation,
          dob: b.dob === undefined ? null : dayStart(b.dob),
          gender: b.gender ?? null,
          nationality: b.nationality ?? null,
          createdById: p.employeeId,
        },
      });
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "TRAVELLER_CREATED",
        entityType: "Traveller",
        entityId: created.id,
        after: { customerId: cust.id, changedFields: presentFields(b) },
      });
      await this.activity.record(tx, {
        organizationId: p.organizationId,
        customerId: cust.id,
        actorId: p.employeeId,
        type: "traveller.added",
        payload: { travellerId: created.id },
      });
      return created;
    });
    return travellerView(row, true);
  }

  async update(
    p: Principal,
    travellerId: string,
    b: UpdateTravellerRequest,
    meta: CrmMeta,
  ): Promise<Traveller> {
    const start = await this.loadEditable(p, travellerId);
    const row = await this.prisma.$transaction(async (tx) => {
      await lockCustomerActive(tx, p.organizationId, start.customerId);
      const cur = await tx.traveller.findFirst({
        where: { id: start.id, organizationId: p.organizationId },
      });
      if (!cur) throw new NotFoundException();
      if (cur.archivedAt !== null) {
        throw crmBusinessRule("traveller_archived", "Restore the traveller before editing it");
      }
      assertNotFutureDate(b.dob ?? undefined, "dob");

      const data: Prisma.TravellerUncheckedUpdateManyInput = {};
      const changed: string[] = [];
      if (b.name !== undefined && b.name !== cur.name) {
        data.name = b.name;
        changed.push("name");
      }
      if (b.relation !== undefined && b.relation !== cur.relationship) {
        data.relationship = b.relation;
        changed.push("relation");
      }
      if (b.dob !== undefined && (b.dob ?? null) !== (cur.dob === null ? null : isoDay(cur.dob))) {
        data.dob = b.dob === null ? null : dayStart(b.dob);
        changed.push("dob");
      }
      if (b.gender !== undefined && b.gender !== cur.gender) {
        data.gender = b.gender;
        changed.push("gender");
      }
      if (b.nationality !== undefined && b.nationality !== cur.nationality) {
        data.nationality = b.nationality;
        changed.push("nationality");
      }

      // A request that changes nothing writes nothing; a stale expectedVersion is still a conflict.
      if (changed.length === 0) {
        if (b.expectedVersion !== cur.version) {
          throw new VersionConflictException(String(cur.version));
        }
        return cur;
      }

      const res = await tx.traveller.updateMany({
        where: { id: cur.id, organizationId: p.organizationId, version: b.expectedVersion },
        data: { ...data, version: { increment: 1 } },
      });
      if (res.count === 0) {
        const latest = await tx.traveller.findFirstOrThrow({
          where: { id: cur.id, organizationId: p.organizationId },
          select: { version: true },
        });
        throw new VersionConflictException(String(latest.version));
      }
      const updated = await tx.traveller.findUniqueOrThrow({ where: { id: cur.id } });
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "TRAVELLER_UPDATED",
        entityType: "Traveller",
        entityId: cur.id,
        after: { customerId: cur.customerId, changedFields: changed },
      });
      await this.activity.record(tx, {
        organizationId: p.organizationId,
        customerId: cur.customerId,
        actorId: p.employeeId,
        type: "traveller.updated",
        payload: { travellerId: cur.id },
      });
      return updated;
    });
    return travellerView(row, true);
  }

  archive(p: Principal, travellerId: string, expectedVersion: number, meta: CrmMeta) {
    return this.setArchived(p, travellerId, expectedVersion, meta, true);
  }

  restore(p: Principal, travellerId: string, expectedVersion: number, meta: CrmMeta) {
    return this.setArchived(p, travellerId, expectedVersion, meta, false);
  }

  private async setArchived(
    p: Principal,
    travellerId: string,
    expectedVersion: number,
    meta: CrmMeta,
    archive: boolean,
  ): Promise<Traveller> {
    const start = await this.loadEditable(p, travellerId);
    const row = await this.prisma.$transaction(async (tx) => {
      await lockCustomerActive(tx, p.organizationId, start.customerId);
      const cur = await tx.traveller.findFirst({
        where: { id: start.id, organizationId: p.organizationId },
      });
      if (!cur) throw new NotFoundException();
      if (cur.version !== expectedVersion) throw new VersionConflictException(String(cur.version));
      if (archive && cur.archivedAt !== null) {
        throw crmBusinessRule("already_archived", "The traveller is already archived");
      }
      if (!archive && cur.archivedAt === null) {
        throw crmBusinessRule("not_archived", "The traveller is not archived");
      }
      if (!archive) await assertUnderLimit(tx, p.organizationId, cur.customerId);

      const res = await tx.traveller.updateMany({
        where: { id: cur.id, organizationId: p.organizationId, version: expectedVersion },
        data: { archivedAt: archive ? new Date() : null, version: { increment: 1 } },
      });
      if (res.count === 0) {
        const latest = await tx.traveller.findFirstOrThrow({
          where: { id: cur.id, organizationId: p.organizationId },
          select: { version: true },
        });
        throw new VersionConflictException(String(latest.version));
      }
      const updated = await tx.traveller.findUniqueOrThrow({ where: { id: cur.id } });
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: archive ? "TRAVELLER_ARCHIVED" : "TRAVELLER_RESTORED",
        entityType: "Traveller",
        entityId: cur.id,
        after: { customerId: cur.customerId },
      });
      await this.activity.record(tx, {
        organizationId: p.organizationId,
        customerId: cur.customerId,
        actorId: p.employeeId,
        type: archive ? "traveller.removed" : "traveller.added",
        payload: { travellerId: cur.id },
      });
      return updated;
    });
    return travellerView(row, true);
  }

  /** The traveller, if its customer is within the caller's customers.edit scope; else 404. */
  private async loadEditable(p: Principal, travellerId: string): Promise<TravellerRow> {
    const t = await this.prisma.traveller.findFirst({
      where: { id: travellerId, organizationId: p.organizationId },
    });
    if (!t) throw new NotFoundException();
    await scopedCustomer(this.access, p, t.customerId, "customers.edit");
    return t;
  }
}

/** Field names present in a create request (never their values). */
function presentFields(b: CreateTravellerRequest): string[] {
  return (["name", "relation", "dob", "gender", "nationality"] as const).filter(
    (k) => b[k] !== undefined,
  );
}
