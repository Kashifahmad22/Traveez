/**
 * SUP-2-BE hotel room categories and availability periods (D-085). Scope: `hotels.view` to read,
 * `hotels.edit` to write, decided on the hotel (HotelChildAccess). No commercial data here.
 *
 * Every write: scoped load → transaction (hotel row lock FOR UPDATE, archived hotel → 422
 * record_archived; child row lock FOR UPDATE, version check → 409, state check) → write → AuditLog row,
 * all in one transaction. Audit rows carry ids, dates, status and bed/occupancy codes only: never a
 * note, a description or a reason text. Free text stays on the row itself.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  type AvailabilityPeriod,
  type CreateAvailabilityRequest,
  type CreateRoomCategoryRequest,
  type RoomCategory,
  type UpdateRoomCategoryRequest,
} from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { VersionConflictException } from "../access/exceptions";
import { AuditService } from "../audit/audit.service";
import type { CrmMeta } from "../crm/crm-common";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { lockHotel } from "./catalog-lock";
import {
  AVAILABILITY_INCLUDE,
  HotelChildAccess,
  hotelRuleViolation,
  lockAvailabilityInHotel,
  lockRoomInHotel,
} from "./hotel-child-access";
import { availabilityOf, roomCategoryOf } from "./hotel-rates-views";

const ROOM_FIELDS = [
  "name",
  "maxAdults",
  "maxChildren",
  "maxOccupancy",
  "bedType",
  "description",
] as const;

const day = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);

function auditBase(p: Principal, meta: CrmMeta) {
  return {
    organizationId: p.organizationId,
    actorUserId: p.userId,
    actorIp: meta.ip,
    requestId: meta.requestId,
  };
}

/** Hotel archive check under the hotel's lock (every write refuses an archived hotel). */
async function assertHotelOpen(tx: Tx, organizationId: string, hotelId: string) {
  const lock = await lockHotel(tx, organizationId, hotelId);
  if (lock.archivedAt !== null) {
    throw hotelRuleViolation("record_archived", "Restore the hotel before changing it");
  }
  return lock;
}

@Injectable()
export class HotelRoomsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(HotelChildAccess) private readonly child: HotelChildAccess,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  // ---- room categories -------------------------------------------------------------------------

  async listRooms(p: Principal, hotelId: string, includeArchived: boolean) {
    const h = await this.child.hotelScoped(p, HotelChildAccess.VIEW, hotelId);
    const rows = await this.prisma.hotelRoomCategory.findMany({
      where: {
        hotelId: h.id,
        organizationId: p.organizationId,
        ...(includeArchived ? {} : { archivedAt: null }),
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    return { items: rows.map(roomCategoryOf) };
  }

  async createRoom(
    p: Principal,
    hotelId: string,
    b: CreateRoomCategoryRequest,
    meta: CrmMeta,
  ): Promise<RoomCategory> {
    const h = await this.child.hotelScoped(p, HotelChildAccess.EDIT, hotelId);
    const row = await this.prisma.$transaction(async (tx) => {
      await assertHotelOpen(tx, p.organizationId, h.id);
      const created = await tx.hotelRoomCategory.create({
        data: {
          organizationId: p.organizationId,
          hotelId: h.id,
          name: b.name,
          maxAdults: b.maxAdults,
          maxChildren: b.maxChildren,
          maxOccupancy: b.maxOccupancy,
          bedType: b.bedType ?? null,
          description: b.description ?? null,
        },
      });
      await this.audit.record(tx, {
        ...auditBase(p, meta),
        action: "HOTEL_ROOM_CREATED",
        entityType: "HotelRoomCategory",
        entityId: created.id,
        after: { hotelId: h.id } as Prisma.InputJsonObject,
      });
      return created;
    });
    return roomCategoryOf(row);
  }

  async updateRoom(
    p: Principal,
    roomId: string,
    b: UpdateRoomCategoryRequest,
    meta: CrmMeta,
  ): Promise<RoomCategory> {
    const cur0 = await this.child.roomScoped(p, HotelChildAccess.EDIT, roomId);
    const row = await this.prisma.$transaction(async (tx) => {
      await assertHotelOpen(tx, p.organizationId, cur0.hotelId);
      const lock = await lockRoomInHotel(tx, p.organizationId, cur0.hotelId, roomId);
      if (lock.archivedAt !== null) {
        throw hotelRuleViolation("record_archived", "Restore the room category before changing it");
      }
      const cur = await tx.hotelRoomCategory.findUniqueOrThrow({ where: { id: roomId } });
      if (b.expectedVersion !== cur.version)
        throw new VersionConflictException(String(cur.version));

      const next = {
        name: b.name ?? cur.name,
        maxAdults: b.occupancy?.maxAdults ?? cur.maxAdults,
        maxChildren: b.occupancy?.maxChildren ?? cur.maxChildren,
        maxOccupancy: b.occupancy?.maxOccupancy ?? cur.maxOccupancy,
        bedType: b.bedType === undefined ? cur.bedType : b.bedType,
        description: b.description === undefined ? cur.description : b.description,
      };
      const before: Record<string, unknown> = {
        name: cur.name,
        maxAdults: cur.maxAdults,
        maxChildren: cur.maxChildren,
        maxOccupancy: cur.maxOccupancy,
        bedType: cur.bedType,
        description: cur.description,
      };
      const changed = ROOM_FIELDS.filter(
        (f) => JSON.stringify(before[f]) !== JSON.stringify(next[f]),
      );
      // A request that changes nothing writes nothing (the version is not bumped).
      if (changed.length === 0) return cur;

      const res = await tx.hotelRoomCategory.updateMany({
        where: { id: roomId, organizationId: p.organizationId, version: b.expectedVersion },
        data: { ...next, version: { increment: 1 } },
      });
      if (res.count === 0) throw new VersionConflictException(String(lock.version));
      await this.audit.record(tx, {
        ...auditBase(p, meta),
        action: "HOTEL_ROOM_UPDATED",
        entityType: "HotelRoomCategory",
        entityId: roomId,
        after: { changedFields: changed } as Prisma.InputJsonObject,
      });
      return tx.hotelRoomCategory.findUniqueOrThrow({ where: { id: roomId } });
    });
    return roomCategoryOf(row);
  }

  async setRoomArchived(
    p: Principal,
    roomId: string,
    archive: boolean,
    expectedVersion: number,
    meta: CrmMeta,
  ): Promise<RoomCategory> {
    const cur0 = await this.child.roomScoped(p, HotelChildAccess.EDIT, roomId);
    const row = await this.prisma.$transaction(async (tx) => {
      await assertHotelOpen(tx, p.organizationId, cur0.hotelId);
      const lock = await lockRoomInHotel(tx, p.organizationId, cur0.hotelId, roomId);
      if (archive && lock.archivedAt !== null) {
        throw hotelRuleViolation("already_archived", "The room category is already archived");
      }
      if (!archive && lock.archivedAt === null) {
        throw hotelRuleViolation("not_archived", "The room category is not archived");
      }
      if (lock.version !== expectedVersion)
        throw new VersionConflictException(String(lock.version));
      const res = await tx.hotelRoomCategory.updateMany({
        where: {
          id: roomId,
          organizationId: p.organizationId,
          version: expectedVersion,
          archivedAt: archive ? null : { not: null },
        },
        data: { archivedAt: archive ? new Date() : null, version: { increment: 1 } },
      });
      if (res.count === 0) throw new VersionConflictException(String(lock.version));
      await this.audit.record(tx, {
        ...auditBase(p, meta),
        action: archive ? "HOTEL_ROOM_ARCHIVED" : "HOTEL_ROOM_RESTORED",
        entityType: "HotelRoomCategory",
        entityId: roomId,
        before: { archived: !archive } as Prisma.InputJsonObject,
        after: { archived: archive } as Prisma.InputJsonObject,
      });
      return tx.hotelRoomCategory.findUniqueOrThrow({ where: { id: roomId } });
    });
    return roomCategoryOf(row);
  }

  // ---- availability ----------------------------------------------------------------------------

  async listAvailability(
    p: Principal,
    hotelId: string,
    from: string,
    to: string,
  ): Promise<{ items: AvailabilityPeriod[] }> {
    const h = await this.child.hotelScoped(p, HotelChildAccess.VIEW, hotelId);
    const rows = await this.prisma.hotelAvailability.findMany({
      where: {
        hotelId: h.id,
        organizationId: p.organizationId,
        removedAt: null,
        dateFrom: { lte: day(to) },
        dateTo: { gte: day(from) },
      },
      include: AVAILABILITY_INCLUDE,
      orderBy: [{ dateFrom: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    });
    return { items: rows.map(availabilityOf) };
  }

  async createAvailability(
    p: Principal,
    hotelId: string,
    b: CreateAvailabilityRequest,
    meta: CrmMeta,
  ): Promise<AvailabilityPeriod> {
    const h = await this.child.hotelScoped(p, HotelChildAccess.EDIT, hotelId);
    const id = await this.prisma.$transaction(async (tx) => {
      await assertHotelOpen(tx, p.organizationId, h.id);
      if (b.roomCategoryId !== null) {
        const room = await lockRoomInHotel(tx, p.organizationId, h.id, b.roomCategoryId);
        if (room.archivedAt !== null) {
          throw hotelRuleViolation("room_archived", "This room category is archived");
        }
      }
      const created = await tx.hotelAvailability.create({
        data: {
          organizationId: p.organizationId,
          hotelId: h.id,
          roomCategoryId: b.roomCategoryId,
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
        action: "HOTEL_AVAILABILITY_SET",
        entityType: "HotelAvailability",
        entityId: created.id,
        after: {
          hotelId: h.id,
          roomCategoryId: b.roomCategoryId,
          dateFrom: b.dateFrom,
          dateTo: b.dateTo,
          status: b.status,
        } as Prisma.InputJsonObject,
      });
      return created.id;
    });
    const row = await this.prisma.hotelAvailability.findFirstOrThrow({
      where: { id, organizationId: p.organizationId },
      include: AVAILABILITY_INCLUDE,
    });
    return availabilityOf(row);
  }

  async removeAvailability(p: Principal, id: string, meta: CrmMeta): Promise<void> {
    const cur = await this.child.availabilityScoped(p, HotelChildAccess.EDIT, id);
    await this.prisma.$transaction(async (tx) => {
      await assertHotelOpen(tx, p.organizationId, cur.hotelId);
      const lock = await lockAvailabilityInHotel(tx, p.organizationId, cur.hotelId, id);
      // Already removed: gone for the caller, like any missing period.
      if (lock.removedAt !== null) throw new NotFoundException();
      await tx.hotelAvailability.updateMany({
        where: { id, organizationId: p.organizationId, removedAt: null },
        data: { removedAt: new Date() },
      });
      await this.audit.record(tx, {
        ...auditBase(p, meta),
        action: "HOTEL_AVAILABILITY_REMOVED",
        entityType: "HotelAvailability",
        entityId: id,
        before: {
          hotelId: cur.hotelId,
          roomCategoryId: cur.roomCategoryId,
          dateFrom: cur.dateFrom.toISOString().slice(0, 10),
          dateTo: cur.dateTo.toISOString().slice(0, 10),
          status: cur.status,
        } as Prisma.InputJsonObject,
      });
    });
  }
}
