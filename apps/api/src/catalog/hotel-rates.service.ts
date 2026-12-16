/**
 * SUP-2-BE hotel contracts and seasonal rate cards (D-085). Every method first requires
 * `sensitive.hotel_rates` (403 naming it, before anything is read or written), then the hotel scope
 * (`hotels.view` to read, `hotels.edit` to write; identical 404s).
 *
 * Rates are immutable. Revise inserts the new ACTIVE row (superseding the old one through supersedesId)
 * and then marks the old row SUPERSEDED; retire marks a row RETIRED. Among ACTIVE rows of one room
 * category and meal plan no two may both apply on a date (ratesConflict, checked here and again by a
 * PostgreSQL trigger that serialises per room and meal plan). The room row is locked FOR UPDATE for
 * every rate write, so concurrent creates for one room queue behind each other.
 *
 * Audit rows carry ids, dates, codes, the meal plan and the new status only: never an amount, a note,
 * a cancel reason or an end reason. Those texts stay on their rows.
 */
import { Inject, Injectable } from "@nestjs/common";
import {
  type CreateContractRequest,
  type HotelContract,
  type HotelRate,
  type RateInput,
  type RateListQuery,
  type ReviseRateRequest,
  type UpdateContractRequest,
  rateAppliesOn,
  ratesConflict,
} from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { VersionConflictException } from "../access/exceptions";
import { AuditService } from "../audit/audit.service";
import type { CrmMeta } from "../crm/crm-common";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { lockHotel } from "./catalog-lock";
import {
  assertHotelRates,
  CONTRACT_INCLUDE,
  HotelChildAccess,
  hotelRuleViolation,
  lockContractInHotel,
  lockRateInHotel,
  lockRoomInHotel,
  RATE_INCLUDE,
} from "./hotel-child-access";
import { contractOf, dayOf, rateOf } from "./hotel-rates-views";

const CONTRACT_FIELDS = ["name", "reference", "notes", "validFrom", "validTo"] as const;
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

async function assertHotelOpen(tx: Tx, organizationId: string, hotelId: string) {
  const lock = await lockHotel(tx, organizationId, hotelId);
  if (lock.archivedAt !== null) {
    throw hotelRuleViolation("record_archived", "Restore the hotel before changing it");
  }
  return lock;
}

@Injectable()
export class HotelRatesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(HotelChildAccess) private readonly child: HotelChildAccess,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  // ---- contracts -------------------------------------------------------------------------------

  async listContracts(p: Principal, hotelId: string): Promise<{ items: HotelContract[] }> {
    assertHotelRates(p);
    const h = await this.child.hotelScoped(p, HotelChildAccess.VIEW, hotelId);
    const rows = await this.prisma.hotelContract.findMany({
      where: { hotelId: h.id, organizationId: p.organizationId },
      include: CONTRACT_INCLUDE,
      orderBy: [{ validFrom: "desc" }, { id: "asc" }],
    });
    const counts = await this.activeRateCounts(
      p.organizationId,
      rows.map((r) => r.id),
    );
    return { items: rows.map((r) => contractOf(r, counts.get(r.id) ?? 0)) };
  }

  async createContract(
    p: Principal,
    hotelId: string,
    b: CreateContractRequest,
    meta: CrmMeta,
  ): Promise<HotelContract> {
    assertHotelRates(p);
    const h = await this.child.hotelScoped(p, HotelChildAccess.EDIT, hotelId);
    const id = await this.prisma.$transaction(async (tx) => {
      await assertHotelOpen(tx, p.organizationId, h.id);
      const created = await tx.hotelContract.create({
        data: {
          organizationId: p.organizationId,
          hotelId: h.id,
          name: b.name,
          reference: b.reference ?? null,
          notes: b.notes ?? null,
          validFrom: day(b.validFrom),
          validTo: day(b.validTo),
          status: "ACTIVE",
          createdById: p.employeeId,
        },
        select: { id: true },
      });
      await this.audit.record(tx, {
        ...auditBase(p, meta),
        action: "HOTEL_CONTRACT_CREATED",
        entityType: "HotelContract",
        entityId: created.id,
        after: {
          hotelId: h.id,
          validFrom: b.validFrom,
          validTo: b.validTo,
          status: "ACTIVE",
        } as Prisma.InputJsonObject,
      });
      return created.id;
    });
    return this.contractView(p, id);
  }

  async updateContract(
    p: Principal,
    id: string,
    b: UpdateContractRequest,
    meta: CrmMeta,
  ): Promise<HotelContract> {
    assertHotelRates(p);
    const cur0 = await this.child.contractScoped(p, HotelChildAccess.EDIT, id);
    await this.prisma.$transaction(async (tx) => {
      await assertHotelOpen(tx, p.organizationId, cur0.hotelId);
      const lock = await lockContractInHotel(tx, p.organizationId, cur0.hotelId, id);
      if (b.expectedVersion !== lock.version)
        throw new VersionConflictException(String(lock.version));
      if (lock.status === "CANCELLED") {
        throw hotelRuleViolation("contract_cancelled", "A cancelled contract cannot be changed");
      }
      const cur = await tx.hotelContract.findUniqueOrThrow({ where: { id } });
      const validFrom = b.validity ? b.validity.validFrom : dayOf(cur.validFrom);
      const validTo = b.validity ? b.validity.validTo : dayOf(cur.validTo);
      const next = {
        name: b.name ?? cur.name,
        reference: b.reference === undefined ? cur.reference : b.reference,
        notes: b.notes === undefined ? cur.notes : b.notes,
        validFrom,
        validTo,
      };
      const before = {
        name: cur.name,
        reference: cur.reference,
        notes: cur.notes,
        validFrom: dayOf(cur.validFrom),
        validTo: dayOf(cur.validTo),
      };
      const changed = CONTRACT_FIELDS.filter(
        (f) => JSON.stringify(before[f]) !== JSON.stringify(next[f]),
      );
      if (changed.length === 0) return;

      if (changed.includes("validFrom") || changed.includes("validTo")) {
        // Every linked ACTIVE rate must still lie inside the new validity.
        const linked = await tx.hotelRate.findMany({
          where: { organizationId: p.organizationId, contractId: id, status: "ACTIVE" },
          select: { validFrom: true, validTo: true },
        });
        if (linked.some((r) => dayOf(r.validFrom) < validFrom || dayOf(r.validTo) > validTo)) {
          throw hotelRuleViolation(
            "outside_contract",
            "An ACTIVE rate linked to this contract falls outside it",
          );
        }
      }

      const res = await tx.hotelContract.updateMany({
        where: { id, organizationId: p.organizationId, version: b.expectedVersion },
        data: {
          name: next.name,
          reference: next.reference,
          notes: next.notes,
          validFrom: day(next.validFrom),
          validTo: day(next.validTo),
          version: { increment: 1 },
        },
      });
      if (res.count === 0) throw new VersionConflictException(String(lock.version));
      await this.audit.record(tx, {
        ...auditBase(p, meta),
        action: "HOTEL_CONTRACT_UPDATED",
        entityType: "HotelContract",
        entityId: id,
        after: { changedFields: changed } as Prisma.InputJsonObject,
      });
    });
    return this.contractView(p, id);
  }

  async cancelContract(
    p: Principal,
    id: string,
    expectedVersion: number,
    reason: string,
    meta: CrmMeta,
  ): Promise<HotelContract> {
    assertHotelRates(p);
    const cur0 = await this.child.contractScoped(p, HotelChildAccess.EDIT, id);
    await this.prisma.$transaction(async (tx) => {
      await assertHotelOpen(tx, p.organizationId, cur0.hotelId);
      const lock = await lockContractInHotel(tx, p.organizationId, cur0.hotelId, id);
      if (expectedVersion !== lock.version)
        throw new VersionConflictException(String(lock.version));
      if (lock.status === "CANCELLED") {
        throw hotelRuleViolation("contract_cancelled", "The contract is already cancelled");
      }
      const active = await tx.hotelRate.count({
        where: { organizationId: p.organizationId, contractId: id, status: "ACTIVE" },
      });
      if (active > 0) {
        throw hotelRuleViolation(
          "contract_has_active_rates",
          "End or revise the ACTIVE rates of this contract first",
        );
      }
      const res = await tx.hotelContract.updateMany({
        where: { id, organizationId: p.organizationId, version: expectedVersion },
        data: { status: "CANCELLED", cancelReason: reason, version: { increment: 1 } },
      });
      if (res.count === 0) throw new VersionConflictException(String(lock.version));
      await this.audit.record(tx, {
        ...auditBase(p, meta),
        action: "HOTEL_CONTRACT_CANCELLED",
        entityType: "HotelContract",
        entityId: id,
        after: { hotelId: cur0.hotelId, status: "CANCELLED" } as Prisma.InputJsonObject,
      });
    });
    return this.contractView(p, id);
  }

  // ---- rates -----------------------------------------------------------------------------------

  async listRates(
    p: Principal,
    hotelId: string,
    q: RateListQuery,
  ): Promise<{ items: HotelRate[] }> {
    assertHotelRates(p);
    const h = await this.child.hotelScoped(p, HotelChildAccess.VIEW, hotelId);
    const rows = await this.prisma.hotelRate.findMany({
      where: {
        hotelId: h.id,
        organizationId: p.organizationId,
        ...(q.status === "active" ? { status: "ACTIVE" as const } : {}),
        ...(q.roomCategoryId ? { roomCategoryId: q.roomCategoryId } : {}),
        ...(q.mealPlan ? { mealPlan: q.mealPlan } : {}),
        ...(q.appliesOn
          ? { validFrom: { lte: day(q.appliesOn) }, validTo: { gte: day(q.appliesOn) } }
          : {}),
      },
      include: RATE_INCLUDE,
    });
    const applies = (r: (typeof rows)[number]) =>
      q.appliesOn === undefined ||
      rateAppliesOn(
        { validFrom: dayOf(r.validFrom), validTo: dayOf(r.validTo), days: r.days },
        q.appliesOn,
      );
    const sorted = rows
      .filter(applies)
      .sort(
        (a, b) =>
          a.roomCategory.name.localeCompare(b.roomCategory.name) ||
          a.mealPlan.localeCompare(b.mealPlan) ||
          dayOf(a.validFrom).localeCompare(dayOf(b.validFrom)) ||
          (a.days[0] ?? 0) - (b.days[0] ?? 0) ||
          a.id.localeCompare(b.id),
      );
    return { items: sorted.map(rateOf) };
  }

  async rateHistory(p: Principal, id: string): Promise<{ items: HotelRate[] }> {
    assertHotelRates(p);
    const start = await this.child.rateScoped(p, HotelChildAccess.VIEW, id);
    // Walk back to the first revision, then forward to the newest one (oldest first).
    let root = start;
    while (root.supersedesId !== null) {
      const prev = await this.prisma.hotelRate.findFirst({
        where: { id: root.supersedesId, organizationId: p.organizationId },
        include: RATE_INCLUDE,
      });
      if (!prev) break;
      root = prev;
    }
    const items = [root];
    let cur = root;
    while (cur.supersededById !== null) {
      const next = await this.prisma.hotelRate.findFirst({
        where: { id: cur.supersededById, organizationId: p.organizationId },
        include: RATE_INCLUDE,
      });
      if (!next) break;
      items.push(next);
      cur = next;
    }
    return { items: items.map(rateOf) };
  }

  async createRate(
    p: Principal,
    hotelId: string,
    input: RateInput,
    meta: CrmMeta,
  ): Promise<HotelRate> {
    assertHotelRates(p);
    const h = await this.child.hotelScoped(p, HotelChildAccess.EDIT, hotelId);
    let id: string;
    try {
      id = await this.prisma.$transaction(async (tx) => {
        await assertHotelOpen(tx, p.organizationId, h.id);
        await this.validateRate(tx, p, h.id, input, null);
        const created = await tx.hotelRate.create({
          data: this.rateData(p, h.id, input, null),
          select: { id: true },
        });
        await this.audit.record(tx, {
          ...auditBase(p, meta),
          action: "HOTEL_RATE_CREATED",
          entityType: "HotelRate",
          entityId: created.id,
          after: this.rateAudit(h.id, input),
        });
        return created.id;
      });
    } catch (e) {
      if (isDbOverlap(e))
        throw hotelRuleViolation(
          "rate_overlap",
          "An ACTIVE rate of this room and meal plan already applies on these dates",
        );
      throw e;
    }
    return this.rateView(p, id);
  }

  async reviseRate(
    p: Principal,
    id: string,
    b: ReviseRateRequest,
    meta: CrmMeta,
  ): Promise<HotelRate> {
    assertHotelRates(p);
    const cur0 = await this.child.rateScoped(p, HotelChildAccess.EDIT, id);
    let newId: string;
    try {
      newId = await this.prisma.$transaction(async (tx) => {
        await assertHotelOpen(tx, p.organizationId, cur0.hotelId);
        const old = await lockRateInHotel(tx, p.organizationId, cur0.hotelId, id);
        if (b.expectedVersion !== old.version)
          throw new VersionConflictException(String(old.version));
        if (old.status !== "ACTIVE") {
          throw hotelRuleViolation("rate_not_active", "Only an ACTIVE rate can be revised");
        }
        // The old row is still ACTIVE here: the overlap check ignores it (it is the row replaced).
        await this.validateRate(tx, p, cur0.hotelId, b.rate, old.id);
        const created = await tx.hotelRate.create({
          data: this.rateData(p, cur0.hotelId, b.rate, old.id),
          select: { id: true },
        });
        const res = await tx.hotelRate.updateMany({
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
          action: "HOTEL_RATE_REVISED",
          entityType: "HotelRate",
          entityId: created.id,
          after: {
            ...this.rateAudit(cur0.hotelId, b.rate),
            supersedesId: old.id,
          } as Prisma.InputJsonObject,
        });
        return created.id;
      });
    } catch (e) {
      if (isDbOverlap(e))
        throw hotelRuleViolation(
          "rate_overlap",
          "An ACTIVE rate of this room and meal plan already applies on these dates",
        );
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
  ): Promise<HotelRate> {
    assertHotelRates(p);
    const cur0 = await this.child.rateScoped(p, HotelChildAccess.EDIT, id);
    await this.prisma.$transaction(async (tx) => {
      await assertHotelOpen(tx, p.organizationId, cur0.hotelId);
      const lock = await lockRateInHotel(tx, p.organizationId, cur0.hotelId, id);
      if (expectedVersion !== lock.version)
        throw new VersionConflictException(String(lock.version));
      if (lock.status !== "ACTIVE") {
        throw hotelRuleViolation("rate_not_active", "Only an ACTIVE rate can be retired");
      }
      const res = await tx.hotelRate.updateMany({
        where: { id, organizationId: p.organizationId, version: expectedVersion, status: "ACTIVE" },
        data: { status: "RETIRED", endReason: reason, version: { increment: 1 } },
      });
      if (res.count === 0) throw new VersionConflictException(String(lock.version));
      await this.audit.record(tx, {
        ...auditBase(p, meta),
        action: "HOTEL_RATE_RETIRED",
        entityType: "HotelRate",
        entityId: id,
        before: { status: "ACTIVE" } as Prisma.InputJsonObject,
        after: { hotelId: cur0.hotelId, status: "RETIRED" } as Prisma.InputJsonObject,
      });
    });
    return this.rateView(p, id);
  }

  // ---- helpers ---------------------------------------------------------------------------------

  /**
   * Room, contract and overlap rules for a new ACTIVE rate (create or the new row of a revision).
   * `ignoreRateId` is the row being replaced, which stays ACTIVE until the revision commits.
   */
  private async validateRate(
    tx: Tx,
    p: Principal,
    hotelId: string,
    input: RateInput,
    ignoreRateId: string | null,
  ): Promise<void> {
    const room = await lockRoomInHotel(tx, p.organizationId, hotelId, input.roomCategoryId);
    if (room.archivedAt !== null) {
      throw hotelRuleViolation(
        "room_archived",
        "This room category is archived and takes no new rates",
      );
    }
    if (input.contractId !== null) {
      const c = await lockContractInHotel(tx, p.organizationId, hotelId, input.contractId);
      if (c.status === "CANCELLED") {
        throw hotelRuleViolation("contract_cancelled", "A cancelled contract cannot take rates");
      }
      if (day(input.validFrom) < c.validFrom || day(input.validTo) > c.validTo) {
        throw hotelRuleViolation("outside_contract", "The rate lies outside its contract's dates");
      }
    }
    const others = await tx.hotelRate.findMany({
      where: {
        organizationId: p.organizationId,
        roomCategoryId: input.roomCategoryId,
        mealPlan: input.mealPlan,
        status: "ACTIVE",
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
    if (clash) {
      throw hotelRuleViolation(
        "rate_overlap",
        "An ACTIVE rate of this room and meal plan already applies on these dates",
      );
    }
  }

  private rateData(p: Principal, hotelId: string, i: RateInput, supersedesId: string | null) {
    return {
      organizationId: p.organizationId,
      hotelId,
      roomCategoryId: i.roomCategoryId,
      mealPlan: i.mealPlan,
      seasonName: i.seasonName,
      validFrom: day(i.validFrom),
      validTo: day(i.validTo),
      days: [...i.days],
      currency: i.currency,
      singleMinor: BigInt(i.singleMinor),
      doubleMinor: BigInt(i.doubleMinor),
      extraAdultMinor: i.extraAdultMinor === null ? null : BigInt(i.extraAdultMinor),
      childWithBedMinor: i.childWithBedMinor === null ? null : BigInt(i.childWithBedMinor),
      childNoBedMinor: i.childNoBedMinor === null ? null : BigInt(i.childNoBedMinor),
      taxInclusive: i.taxInclusive,
      contractId: i.contractId,
      status: "ACTIVE" as const,
      supersedesId,
      supersededById: null,
      endReason: null,
      createdById: p.employeeId,
      version: 1,
    };
  }

  /** Audit payload of a rate: ids, dates, codes and the meal plan. No amounts, no notes. */
  private rateAudit(hotelId: string, i: RateInput): Prisma.InputJsonObject {
    return {
      hotelId,
      roomCategoryId: i.roomCategoryId,
      mealPlan: i.mealPlan,
      validFrom: i.validFrom,
      validTo: i.validTo,
      contractId: i.contractId,
    } as Prisma.InputJsonObject;
  }

  /** Active linked-rate counts per contract, in one query. */
  private async activeRateCounts(organizationId: string, contractIds: string[]) {
    const out = new Map<string, number>();
    if (contractIds.length === 0) return out;
    const groups = await this.prisma.hotelRate.groupBy({
      by: ["contractId"],
      where: { organizationId, contractId: { in: contractIds }, status: "ACTIVE" },
      _count: { _all: true },
    });
    for (const g of groups) {
      if (g.contractId !== null) out.set(g.contractId, g._count._all);
    }
    return out;
  }

  private async contractView(p: Principal, id: string): Promise<HotelContract> {
    const row = await this.prisma.hotelContract.findFirstOrThrow({
      where: { id, organizationId: p.organizationId },
      include: CONTRACT_INCLUDE,
    });
    const counts = await this.activeRateCounts(p.organizationId, [id]);
    return contractOf(row, counts.get(id) ?? 0);
  }

  private async rateView(p: Principal, id: string): Promise<HotelRate> {
    const row = await this.prisma.hotelRate.findFirstOrThrow({
      where: { id, organizationId: p.organizationId },
      include: RATE_INCLUDE,
    });
    return rateOf(row);
  }
}
