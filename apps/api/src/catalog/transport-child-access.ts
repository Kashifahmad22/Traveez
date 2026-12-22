/**
 * SUP-3-BE access for vehicle rates and availability (D-086; EMPLOYEE_ACCESS §4.4, §4.5). Every child
 * record is decided through its vehicle: a rate or availability period is visible and writable exactly
 * when its vehicle is, under the `transport.*` key in use (CatalogAccessService.vehicleCanAccess, which
 * honours `assigned` through the vehicle's supplier: ResourceAssignment TRANSPORT_VENDOR). Missing,
 * foreign-organisation and out-of-scope records give the identical NotFoundException.
 *
 * Rates also need `sensitive.transport_costs`. It is checked first, before anything is read or written
 * (SUP-2's assertHotelRates does the same), so the 403 names the key.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  type PermissionKey,
  type SensitivePermission,
  type TransportRatesBusinessRuleCode,
} from "@ghar/contracts";
import { hasSensitive, type Principal } from "../access/access-core";
import { BusinessRuleException, PermissionDeniedException } from "../access/exceptions";
import { PrismaService, type Tx } from "../db/prisma.service";
import { CatalogAccessService, catalogKey } from "./catalog-access.service";

export const TRANSPORT_COSTS_KEY: SensitivePermission = "sensitive.transport_costs";

/** 403 naming `sensitive.transport_costs` unless the caller holds it (or is the owner). */
export function assertTransportRates(p: Principal): void {
  if (!hasSensitive(p, TRANSPORT_COSTS_KEY))
    throw new PermissionDeniedException(TRANSPORT_COSTS_KEY);
}

/** 422 BUSINESS_RULE_VIOLATION with one field error (empty path). Codes come from the contract. */
export function transportRuleViolation(
  code: TransportRatesBusinessRuleCode,
  message: string,
): BusinessRuleException {
  return new BusinessRuleException([{ path: "", code, message }]);
}

/** The vehicle fields record scope and the archive check are decided on. */
export const VEHICLE_SCOPE_SELECT = {
  id: true,
  organizationId: true,
  supplierId: true,
  ownerId: true,
  createdById: true,
  departmentId: true,
  archivedAt: true,
  version: true,
} as const;

export const TRANSPORT_RATE_INCLUDE = {
  vehicle: { select: VEHICLE_SCOPE_SELECT },
  charges: { orderBy: { position: "asc" } },
  createdBy: { select: { id: true, name: true } },
} as const;

export const VEHICLE_AVAILABILITY_INCLUDE = {
  vehicle: { select: VEHICLE_SCOPE_SELECT },
  createdBy: { select: { id: true, name: true } },
} as const;

/** The state of one locked rate, read under its row lock. */
export interface LockedTransportRate {
  id: string;
  version: number;
  status: "ACTIVE" | "SUPERSEDED" | "RETIRED";
}

/** Locks one rate of the vehicle FOR UPDATE (404 when it is not in that vehicle). */
export async function lockRateInVehicle(
  tx: Tx,
  organizationId: string,
  vehicleId: string,
  id: string,
): Promise<LockedTransportRate> {
  const rows = await tx.$queryRaw<LockedTransportRate[]>`
    SELECT "id", "version", "status"
      FROM "TransportRate"
     WHERE "id" = ${id}::uuid AND "vehicleId" = ${vehicleId}::uuid
       AND "organizationId" = ${organizationId}::uuid
     FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundException();
  return row;
}

/** Locks one availability period of the vehicle FOR UPDATE (404 when it is not in that vehicle). */
export async function lockAvailabilityInVehicle(
  tx: Tx,
  organizationId: string,
  vehicleId: string,
  id: string,
): Promise<{ id: string; removedAt: Date | null }> {
  const rows = await tx.$queryRaw<{ id: string; removedAt: Date | null }[]>`
    SELECT "id", "removedAt"
      FROM "VehicleAvailability"
     WHERE "id" = ${id}::uuid AND "vehicleId" = ${vehicleId}::uuid
       AND "organizationId" = ${organizationId}::uuid
     FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundException();
  return row;
}

@Injectable()
export class TransportChildAccess {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CatalogAccessService) private readonly access: CatalogAccessService,
  ) {}

  /** The vehicle, when the caller may act on it with `key`; otherwise 404. */
  async vehicleScoped(p: Principal, key: PermissionKey, id: string) {
    const v = await this.prisma.vehicle.findFirst({
      where: { id, organizationId: p.organizationId },
      select: VEHICLE_SCOPE_SELECT,
    });
    if (!v || !(await this.access.vehicleCanAccess(p, key, v))) throw new NotFoundException();
    return v;
  }

  /** A rate, when its vehicle is in the caller's `key` scope; otherwise 404. */
  async rateScoped(p: Principal, key: PermissionKey, id: string) {
    const r = await this.prisma.transportRate.findFirst({
      where: { id, organizationId: p.organizationId },
      include: TRANSPORT_RATE_INCLUDE,
    });
    if (!r || !(await this.access.vehicleCanAccess(p, key, r.vehicle))) {
      throw new NotFoundException();
    }
    return r;
  }

  /** A live availability period (removed ones are gone), when its vehicle is in scope; otherwise 404. */
  async availabilityScoped(p: Principal, key: PermissionKey, id: string) {
    const a = await this.prisma.vehicleAvailability.findFirst({
      where: { id, organizationId: p.organizationId, removedAt: null },
      include: VEHICLE_AVAILABILITY_INCLUDE,
    });
    if (!a || !(await this.access.vehicleCanAccess(p, key, a.vehicle))) {
      throw new NotFoundException();
    }
    return a;
  }

  /** Keys used by the vehicle routes, for readability at call sites. */
  static readonly VIEW = catalogKey("vehicle", "view");
  static readonly EDIT = catalogKey("vehicle", "edit");
}
