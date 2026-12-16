/**
 * SUP-3-BE vehicle availability periods (D-086). Every method is decided through the vehicle under
 * `transport.view` (read) or `transport.edit` (write), with identical 404s. No sensitive key applies:
 * availability carries no commercial field. Removal is a stamp (removedAt), so the period stays for
 * history and leaves every listing. Writes lock the vehicle FOR UPDATE and refuse an archived vehicle
 * (422 record_archived), in the same transaction as their audit row.
 *
 * Audit rows carry ids, dates and the status only: never the note.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { CreateVehicleAvailabilityRequest, VehicleAvailabilityPeriod } from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { AuditService } from "../audit/audit.service";
import type { CrmMeta } from "../crm/crm-common";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { lockVehicle } from "./catalog-lock";
import {
  lockAvailabilityInVehicle,
  TransportChildAccess,
  transportRuleViolation,
  VEHICLE_AVAILABILITY_INCLUDE,
} from "./transport-child-access";
import { dayOf, vehicleAvailabilityOf } from "./transport-rates-views";

const day = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);

function auditBase(p: Principal, meta: CrmMeta) {
  return {
    organizationId: p.organizationId,
    actorUserId: p.userId,
    actorIp: meta.ip,
    requestId: meta.requestId,
  };
}

/** 422 record_archived unless the vehicle is active; the vehicle row is locked for the transaction. */
async function assertVehicleOpen(tx: Tx, organizationId: string, vehicleId: string): Promise<void> {
  const lock = await lockVehicle(tx, organizationId, vehicleId);
  if (lock.archivedAt !== null) {
    throw transportRuleViolation("record_archived", "Restore the vehicle before changing it");
  }
}

@Injectable()
export class TransportAvailabilityService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TransportChildAccess) private readonly child: TransportChildAccess,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Live periods that touch `from`..`to` (both ends inclusive), oldest first. */
  async listAvailability(
    p: Principal,
    vehicleId: string,
    from: string,
    to: string,
  ): Promise<{ items: VehicleAvailabilityPeriod[] }> {
    const v = await this.child.vehicleScoped(p, TransportChildAccess.VIEW, vehicleId);
    const rows = await this.prisma.vehicleAvailability.findMany({
      where: {
        vehicleId: v.id,
        organizationId: p.organizationId,
        removedAt: null,
        dateFrom: { lte: day(to) },
        dateTo: { gte: day(from) },
      },
      include: VEHICLE_AVAILABILITY_INCLUDE,
      orderBy: [{ dateFrom: "asc" }, { id: "asc" }],
    });
    return { items: rows.map(vehicleAvailabilityOf) };
  }

  async createAvailability(
    p: Principal,
    vehicleId: string,
    b: CreateVehicleAvailabilityRequest,
    meta: CrmMeta,
  ): Promise<VehicleAvailabilityPeriod> {
    const v = await this.child.vehicleScoped(p, TransportChildAccess.EDIT, vehicleId);
    const id = await this.prisma.$transaction(async (tx) => {
      await assertVehicleOpen(tx, p.organizationId, v.id);
      const created = await tx.vehicleAvailability.create({
        data: {
          organizationId: p.organizationId,
          vehicleId: v.id,
          dateFrom: day(b.dateFrom),
          dateTo: day(b.dateTo),
          status: b.status,
          note: b.note ?? null,
          createdById: p.employeeId,
        },
        select: { id: true },
      });
      await this.audit.record(tx, {
        ...auditBase(p, meta),
        action: "VEHICLE_AVAILABILITY_SET",
        entityType: "VehicleAvailability",
        entityId: created.id,
        after: {
          vehicleId: v.id,
          dateFrom: b.dateFrom,
          dateTo: b.dateTo,
          status: b.status,
        } as Prisma.InputJsonObject,
      });
      return created.id;
    });
    const row = await this.prisma.vehicleAvailability.findFirstOrThrow({
      where: { id, organizationId: p.organizationId },
      include: VEHICLE_AVAILABILITY_INCLUDE,
    });
    return vehicleAvailabilityOf(row);
  }

  async removeAvailability(p: Principal, id: string, meta: CrmMeta): Promise<void> {
    const cur = await this.child.availabilityScoped(p, TransportChildAccess.EDIT, id);
    await this.prisma.$transaction(async (tx) => {
      await assertVehicleOpen(tx, p.organizationId, cur.vehicleId);
      const lock = await lockAvailabilityInVehicle(tx, p.organizationId, cur.vehicleId, id);
      // Already removed: gone for the caller, like any missing period.
      if (lock.removedAt !== null) throw new NotFoundException();
      await tx.vehicleAvailability.updateMany({
        where: { id, organizationId: p.organizationId, removedAt: null },
        data: { removedAt: new Date() },
      });
      await this.audit.record(tx, {
        ...auditBase(p, meta),
        action: "VEHICLE_AVAILABILITY_REMOVED",
        entityType: "VehicleAvailability",
        entityId: id,
        before: {
          vehicleId: cur.vehicleId,
          dateFrom: dayOf(cur.dateFrom),
          dateTo: dayOf(cur.dateTo),
          status: cur.status,
        } as Prisma.InputJsonObject,
      });
    });
  }
}
