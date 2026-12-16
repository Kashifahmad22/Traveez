/**
 * SUP-3-BE vehicle rates (D-086). Every method first requires `sensitive.transport_costs` (403 naming
 * it, before anything is read or written), then the vehicle scope (`transport.view` to read,
 * `transport.edit` to write; identical 404s).
 *
 * Rates are immutable. Revise inserts the new ACTIVE row (superseding the old one through supersedesId)
 * and then marks the old row SUPERSEDED; retire marks a row RETIRED. Among ACTIVE rows of one vehicle
 * with the same transportRateKey no two may both apply on a date (transportRatesConflict, checked here
 * and again by a PostgreSQL trigger that serialises per vehicle and key). The vehicle row is locked FOR
 * UPDATE for every rate write, so concurrent creates for one vehicle queue behind each other. An
 * archived vehicle takes no rate (422 record_archived).
 *
 * Audit rows carry ids, dates, the basis and the charge types only: never an amount, a route, a name
 * or a note. Those texts stay on their rows.
 */
import { Inject, Injectable } from "@nestjs/common";
import {
  TRANSPORT_RATE_BASES,
  type TransportRate,
  type TransportRateInput,
  type TransportRateListQuery,
  type ReviseTransportRateRequest,
  rateAppliesOn,
  ratesConflict,
  transportRateKey,
} from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { VersionConflictException } from "../access/exceptions";
import { AuditService } from "../audit/audit.service";
import type { CrmMeta } from "../crm/crm-common";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { lockVehicle } from "./catalog-lock";
import {
  assertTransportRates,
  lockRateInVehicle,
  TRANSPORT_RATE_INCLUDE,
  TransportChildAccess,
  transportRuleViolation,
} from "./transport-child-access";
import { dayOf, transportRateOf } from "./transport-rates-views";

const day = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);

function auditBase(p: Principal, meta: CrmMeta) {
  return {
    organizationId: p.organizationId,
    actorUserId: p.userId,
    actorIp: meta.ip,
    requestId: meta.requestId,
  };
}

/** The database's overlap trigger raises `rate_overlap`; the same 422 as the service check. */
function isDbOverlap(e: unknown): boolean {
  return e instanceof Error && e.message.includes("rate_overlap");
}

const OVERLAP_MESSAGE = "An ACTIVE rate of this vehicle and route already applies on these dates";

/** 422 record_archived unless the vehicle is active; the vehicle row is locked for the transaction. */
async function assertVehicleOpen(tx: Tx, organizationId: string, vehicleId: string) {
  const lock = await lockVehicle(tx, organizationId, vehicleId);
  if (lock.archivedAt !== null) {
    throw transportRuleViolation("record_archived", "Restore the vehicle before changing it");
  }
  return lock;
}

@Injectable()
export class TransportRatesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TransportChildAccess) private readonly child: TransportChildAccess,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async listRates(
    p: Principal,
    vehicleId: string,
    q: TransportRateListQuery,
  ): Promise<{ items: TransportRate[] }> {
    assertTransportRates(p);
    const v = await this.child.vehicleScoped(p, TransportChildAccess.VIEW, vehicleId);
    const rows = await this.prisma.transportRate.findMany({
      where: {
        vehicleId: v.id,
        organizationId: p.organizationId,
        ...(q.status === "active" ? { status: "ACTIVE" as const } : {}),
        ...(q.basis ? { basis: q.basis } : {}),
        ...(q.appliesOn
          ? { validFrom: { lte: day(q.appliesOn) }, validTo: { gte: day(q.appliesOn) } }
          : {}),
      },
      include: TRANSPORT_RATE_INCLUDE,
    });
    const applies = (r: (typeof rows)[number]) =>
      q.appliesOn === undefined ||
      rateAppliesOn(
        { validFrom: dayOf(r.validFrom), validTo: dayOf(r.validTo), days: r.days },
        q.appliesOn,
      );
    const basisOrder = (b: string) => (TRANSPORT_RATE_BASES as readonly string[]).indexOf(b);
    const sorted = rows
      .filter(applies)
      .sort(
        (a, b) =>
          basisOrder(a.basis) - basisOrder(b.basis) ||
          a.name.localeCompare(b.name) ||
          dayOf(a.validFrom).localeCompare(dayOf(b.validFrom)) ||
          (a.days[0] ?? 0) - (b.days[0] ?? 0) ||
          a.id.localeCompare(b.id),
      );
    return { items: sorted.map(transportRateOf) };
  }

  async rateHistory(p: Principal, id: string): Promise<{ items: TransportRate[] }> {
    assertTransportRates(p);
    const start = await this.child.rateScoped(p, TransportChildAccess.VIEW, id);
    // Walk back to the first revision, then forward to the newest one (oldest first).
    let root = start;
    while (root.supersedesId !== null) {
      const prev = await this.prisma.transportRate.findFirst({
        where: { id: root.supersedesId, organizationId: p.organizationId },
        include: TRANSPORT_RATE_INCLUDE,
      });
      if (!prev) break;
      root = prev;
    }
    const items = [root];
    let cur = root;
    while (cur.supersededById !== null) {
      const next = await this.prisma.transportRate.findFirst({
        where: { id: cur.supersededById, organizationId: p.organizationId },
        include: TRANSPORT_RATE_INCLUDE,
      });
      if (!next) break;
      items.push(next);
      cur = next;
    }
    return { items: items.map(transportRateOf) };
  }

  async createRate(
    p: Principal,
    vehicleId: string,
    input: TransportRateInput,
    meta: CrmMeta,
  ): Promise<TransportRate> {
    assertTransportRates(p);
    const v = await this.child.vehicleScoped(p, TransportChildAccess.EDIT, vehicleId);
    let id: string;
    try {
      id = await this.prisma.$transaction(async (tx) => {
        await assertVehicleOpen(tx, p.organizationId, v.id);
        await this.assertNoOverlap(tx, p, v.id, input, null);
        const created = await tx.transportRate.create({
          data: this.rateData(p, v.id, input, null),
          select: { id: true },
        });
        await this.audit.record(tx, {
          ...auditBase(p, meta),
          action: "TRANSPORT_RATE_CREATED",
          entityType: "TransportRate",
          entityId: created.id,
          after: this.rateAudit(v.id, input),
        });
        return created.id;
      });
    } catch (e) {
      if (isDbOverlap(e)) throw transportRuleViolation("rate_overlap", OVERLAP_MESSAGE);
      throw e;
    }
    return this.rateView(p, id);
  }

  async reviseRate(
    p: Principal,
    id: string,
    b: ReviseTransportRateRequest,
    meta: CrmMeta,
  ): Promise<TransportRate> {
    assertTransportRates(p);
    const cur0 = await this.child.rateScoped(p, TransportChildAccess.EDIT, id);
    let newId: string;
    try {
      newId = await this.prisma.$transaction(async (tx) => {
        await assertVehicleOpen(tx, p.organizationId, cur0.vehicleId);
        const old = await lockRateInVehicle(tx, p.organizationId, cur0.vehicleId, id);
        if (b.expectedVersion !== old.version)
          throw new VersionConflictException(String(old.version));
        if (old.status !== "ACTIVE") {
          throw transportRuleViolation("rate_not_active", "Only an ACTIVE rate can be revised");
        }
        // The old row is still ACTIVE here: the overlap check ignores it (it is the row replaced).
        await this.assertNoOverlap(tx, p, cur0.vehicleId, b.rate, old.id);
        const created = await tx.transportRate.create({
          data: this.rateData(p, cur0.vehicleId, b.rate, old.id),
          select: { id: true },
        });
        const res = await tx.transportRate.updateMany({
          where: {
            id: old.id,
            organizationId: p.organizationId,
            version: b.expectedVersion,
            status: "ACTIVE",
          },
          data: {
            status: "SUPERSEDED",
            supersededById: created.id,
            endReason: b.reason,
            version: { increment: 1 },
          },
        });
        if (res.count === 0) throw new VersionConflictException(String(old.version));
        await this.audit.record(tx, {
          ...auditBase(p, meta),
          action: "TRANSPORT_RATE_REVISED",
          entityType: "TransportRate",
          entityId: created.id,
          after: {
            ...this.rateAudit(cur0.vehicleId, b.rate),
            supersedesId: old.id,
          } as Prisma.InputJsonObject,
        });
        return created.id;
      });
    } catch (e) {
      if (isDbOverlap(e)) throw transportRuleViolation("rate_overlap", OVERLAP_MESSAGE);
      throw e;
    }
    return this.rateView(p, newId);
  }

  async retireRate(
    p: Principal,
    id: string,
    expectedVersion: number,
    reason: string,
    meta: CrmMeta,
  ): Promise<TransportRate> {
    assertTransportRates(p);
    const cur0 = await this.child.rateScoped(p, TransportChildAccess.EDIT, id);
    await this.prisma.$transaction(async (tx) => {
      await assertVehicleOpen(tx, p.organizationId, cur0.vehicleId);
      const lock = await lockRateInVehicle(tx, p.organizationId, cur0.vehicleId, id);
      if (expectedVersion !== lock.version)
        throw new VersionConflictException(String(lock.version));
      if (lock.status !== "ACTIVE") {
        throw transportRuleViolation("rate_not_active", "Only an ACTIVE rate can be retired");
      }
      const res = await tx.transportRate.updateMany({
        where: { id, organizationId: p.organizationId, version: expectedVersion, status: "ACTIVE" },
        data: { status: "RETIRED", endReason: reason, version: { increment: 1 } },
      });
      if (res.count === 0) throw new VersionConflictException(String(lock.version));
      await this.audit.record(tx, {
        ...auditBase(p, meta),
        action: "TRANSPORT_RATE_RETIRED",
        entityType: "TransportRate",
        entityId: id,
        before: { status: "ACTIVE" } as Prisma.InputJsonObject,
        after: { vehicleId: cur0.vehicleId, status: "RETIRED" } as Prisma.InputJsonObject,
      });
    });
    return this.rateView(p, id);
  }

  // ---- helpers ---------------------------------------------------------------------------------

  /**
   * Overlap rule for a new ACTIVE rate (create or the new row of a revision): no ACTIVE rate of the
   * vehicle with the same key may apply on a date the new one applies on. `ignoreRateId` is the row
   * being replaced, which stays ACTIVE until the revision commits.
   */
  private async assertNoOverlap(
    tx: Tx,
    p: Principal,
    vehicleId: string,
    input: TransportRateInput,
    ignoreRateId: string | null,
  ): Promise<void> {
    const others = await tx.transportRate.findMany({
      where: {
        organizationId: p.organizationId,
        vehicleId,
        status: "ACTIVE",
        rateKey: transportRateKey(input),
        ...(ignoreRateId !== null ? { id: { not: ignoreRateId } } : {}),
        validFrom: { lte: day(input.validTo) },
        validTo: { gte: day(input.validFrom) },
      },
      select: { validFrom: true, validTo: true, days: true },
    });
    const clash = others.some((r) =>
      ratesConflict(input, {
        validFrom: dayOf(r.validFrom),
        validTo: dayOf(r.validTo),
        days: r.days,
      }),
    );
    if (clash) throw transportRuleViolation("rate_overlap", OVERLAP_MESSAGE);
  }

  private rateData(
    p: Principal,
    vehicleId: string,
    i: TransportRateInput,
    supersedesId: string | null,
  ) {
    return {
      organizationId: p.organizationId,
      vehicleId,
      basis: i.basis,
      name: i.name,
      routeFrom: i.routeFrom,
      routeTo: i.routeTo,
      validFrom: day(i.validFrom),
      validTo: day(i.validTo),
      days: [...i.days],
      currency: i.currency,
      amountMinor: BigInt(i.amountMinor),
      includedKm: i.includedKm,
      extraKmMinor: i.extraKmMinor === null ? null : BigInt(i.extraKmMinor),
      minKmPerDay: i.minKmPerDay,
      rateKey: transportRateKey(i),
      taxInclusive: i.taxInclusive,
      status: "ACTIVE" as const,
      supersedesId,
      supersededById: null,
      endReason: null,
      createdById: p.employeeId,
      version: 1,
      // Written in the same transaction as the rate (the charge trigger checks it).
      charges: {
        create: i.charges.map((c, position) => ({
          position,
          type: c.type,
          basis: c.basis,
          amountMinor: c.amountMinor === null ? null : BigInt(c.amountMinor),
          label: c.label ?? null,
        })),
      },
    };
  }

  /** Audit payload of a rate: ids, dates, basis and charge types. No amount, route, name or note. */
  private rateAudit(vehicleId: string, i: TransportRateInput): Prisma.InputJsonObject {
    return {
      vehicleId,
      basis: i.basis,
      validFrom: i.validFrom,
      validTo: i.validTo,
      chargeTypes: i.charges.map((c) => c.type),
    } as Prisma.InputJsonObject;
  }

  private async rateView(p: Principal, id: string): Promise<TransportRate> {
    const row = await this.prisma.transportRate.findFirstOrThrow({
      where: { id, organizationId: p.organizationId },
      include: TRANSPORT_RATE_INCLUDE,
    });
    return transportRateOf(row);
  }
}
