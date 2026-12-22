/**
 * SUP-2-BE access for hotel rooms, contracts, rates and availability (D-085; EMPLOYEE_ACCESS §4.4,
 * §4.5). Every child record is decided through its hotel: a room, contract, rate or availability
 * period is visible and writable exactly when its hotel is, under the `hotels.*` key in use
 * (CatalogAccessService.hotelCanAccess, which honours `assigned` through ResourceAssignment(HOTEL)).
 * Missing, foreign-organisation and out-of-scope records give the identical NotFoundException.
 *
 * Contracts and rates also need `sensitive.hotel_rates`. It is checked first, before anything is read
 * or written (the payments and pricing services do the same), so the 403 names the key.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  type HotelRatesBusinessRuleCode,
  type PermissionKey,
  type SensitivePermission,
} from "@ghar/contracts";
import { hasSensitive, type Principal } from "../access/access-core";
import { BusinessRuleException, PermissionDeniedException } from "../access/exceptions";
import { PrismaService, type Tx } from "../db/prisma.service";
import { CatalogAccessService, catalogKey } from "./catalog-access.service";

export const HOTEL_RATES_KEY: SensitivePermission = "sensitive.hotel_rates";

/** 403 naming `sensitive.hotel_rates` unless the caller holds it (or is the owner). */
export function assertHotelRates(p: Principal): void {
  if (!hasSensitive(p, HOTEL_RATES_KEY)) throw new PermissionDeniedException(HOTEL_RATES_KEY);
}

/** 422 BUSINESS_RULE_VIOLATION with one field error (empty path). Codes come from the contract. */
export function hotelRuleViolation(
  code: HotelRatesBusinessRuleCode,
  message: string,
): BusinessRuleException {
  return new BusinessRuleException([{ path: "", code, message }]);
}

/** The hotel fields record scope and the archive check are decided on. */
export const HOTEL_SCOPE_SELECT = {
  id: true,
  organizationId: true,
  ownerId: true,
  createdById: true,
  departmentId: true,
  archivedAt: true,
  version: true,
} as const;

export const ROOM_INCLUDE = { hotel: { select: HOTEL_SCOPE_SELECT } } as const;

export const CONTRACT_INCLUDE = {
  hotel: { select: HOTEL_SCOPE_SELECT },
  createdBy: { select: { id: true, name: true } },
} as const;

export const RATE_INCLUDE = {
  hotel: { select: HOTEL_SCOPE_SELECT },
  roomCategory: { select: { id: true, name: true, archivedAt: true } },
  contract: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
} as const;

export const AVAILABILITY_INCLUDE = {
  hotel: { select: HOTEL_SCOPE_SELECT },
  roomCategory: { select: { id: true, name: true, archivedAt: true } },
  createdBy: { select: { id: true, name: true } },
} as const;

/** The state of one locked room category, contract or rate, read under its row lock. */
export interface LockedRoom {
  id: string;
  version: number;
  archivedAt: Date | null;
}
export interface LockedContract {
  id: string;
  version: number;
  status: "ACTIVE" | "CANCELLED";
  validFrom: Date;
  validTo: Date;
}
export interface LockedRate {
  id: string;
  version: number;
  status: "ACTIVE" | "SUPERSEDED" | "RETIRED";
}

/** Locks one room category of the hotel FOR UPDATE (404 when it is not in that hotel). */
export async function lockRoomInHotel(
  tx: Tx,
  organizationId: string,
  hotelId: string,
  id: string,
): Promise<LockedRoom> {
  const rows = await tx.$queryRaw<LockedRoom[]>`
    SELECT "id", "version", "archivedAt"
      FROM "HotelRoomCategory"
     WHERE "id" = ${id}::uuid AND "hotelId" = ${hotelId}::uuid
       AND "organizationId" = ${organizationId}::uuid
     FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundException();
  return row;
}

/** Locks one contract of the hotel FOR UPDATE (404 when it is not in that hotel). */
export async function lockContractInHotel(
  tx: Tx,
  organizationId: string,
  hotelId: string,
  id: string,
): Promise<LockedContract> {
  const rows = await tx.$queryRaw<LockedContract[]>`
    SELECT "id", "version", "status", "validFrom", "validTo"
      FROM "HotelContract"
     WHERE "id" = ${id}::uuid AND "hotelId" = ${hotelId}::uuid
       AND "organizationId" = ${organizationId}::uuid
     FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundException();
  return row;
}

/** Locks one rate of the hotel FOR UPDATE (404 when it is not in that hotel). */
export async function lockRateInHotel(
  tx: Tx,
  organizationId: string,
  hotelId: string,
  id: string,
): Promise<LockedRate> {
  const rows = await tx.$queryRaw<LockedRate[]>`
    SELECT "id", "version", "status"
      FROM "HotelRate"
     WHERE "id" = ${id}::uuid AND "hotelId" = ${hotelId}::uuid
       AND "organizationId" = ${organizationId}::uuid
     FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundException();
  return row;
}

/** Locks one availability period of the hotel FOR UPDATE (404 when it is not in that hotel). */
export async function lockAvailabilityInHotel(
  tx: Tx,
  organizationId: string,
  hotelId: string,
  id: string,
): Promise<{ id: string; removedAt: Date | null }> {
  const rows = await tx.$queryRaw<{ id: string; removedAt: Date | null }[]>`
    SELECT "id", "removedAt"
      FROM "HotelAvailability"
     WHERE "id" = ${id}::uuid AND "hotelId" = ${hotelId}::uuid
       AND "organizationId" = ${organizationId}::uuid
     FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundException();
  return row;
}

@Injectable()
export class HotelChildAccess {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CatalogAccessService) private readonly access: CatalogAccessService,
  ) {}

  /** The hotel, when the caller may act on it with `key`; otherwise 404. */
  async hotelScoped(p: Principal, key: PermissionKey, hotelId: string) {
    const h = await this.prisma.hotel.findFirst({
      where: { id: hotelId, organizationId: p.organizationId },
      select: HOTEL_SCOPE_SELECT,
    });
    if (!h || !(await this.access.hotelCanAccess(p, key, h))) throw new NotFoundException();
    return h;
  }

  /** A room category, when its hotel is in the caller's `key` scope; otherwise 404. */
  async roomScoped(p: Principal, key: PermissionKey, id: string) {
    const r = await this.prisma.hotelRoomCategory.findFirst({
      where: { id, organizationId: p.organizationId },
      include: ROOM_INCLUDE,
    });
    if (!r || !(await this.access.hotelCanAccess(p, key, r.hotel))) throw new NotFoundException();
    return r;
  }

  /** A contract, when its hotel is in the caller's `key` scope; otherwise 404. */
  async contractScoped(p: Principal, key: PermissionKey, id: string) {
    const c = await this.prisma.hotelContract.findFirst({
      where: { id, organizationId: p.organizationId },
      include: CONTRACT_INCLUDE,
    });
    if (!c || !(await this.access.hotelCanAccess(p, key, c.hotel))) throw new NotFoundException();
    return c;
  }

  /** A rate, when its hotel is in the caller's `key` scope; otherwise 404. */
  async rateScoped(p: Principal, key: PermissionKey, id: string) {
    const r = await this.prisma.hotelRate.findFirst({
      where: { id, organizationId: p.organizationId },
      include: RATE_INCLUDE,
    });
    if (!r || !(await this.access.hotelCanAccess(p, key, r.hotel))) throw new NotFoundException();
    return r;
  }

  /** A live availability period (removed ones are gone), when its hotel is in scope; otherwise 404. */
  async availabilityScoped(p: Principal, key: PermissionKey, id: string) {
    const a = await this.prisma.hotelAvailability.findFirst({
      where: { id, organizationId: p.organizationId, removedAt: null },
      include: AVAILABILITY_INCLUDE,
    });
    if (!a || !(await this.access.hotelCanAccess(p, key, a.hotel))) throw new NotFoundException();
    return a;
  }

  /** Keys used by the hotel routes, for readability at call sites. */
  static readonly VIEW = catalogKey("hotel", "view");
  static readonly EDIT = catalogKey("hotel", "edit");
}
