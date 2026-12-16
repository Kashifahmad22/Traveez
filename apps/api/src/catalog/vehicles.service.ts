/**
 * Vehicle management (ENG-1-BE, D-074). Same pattern as HotelsService: CatalogAccessService for every
 * decision (organisation, `transport.*` record scope, TRANSPORT supplier link), a locked transaction
 * for every mutation, and the AuditLog row in that transaction. Audit rows carry ids, the supplier id
 * and changed field names only: never registration numbers, contacts or notes.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  type CreateVehicleRequest,
  type VehicleDetail,
  type VehicleListQuery,
  type VehicleSummary,
  type UpdateVehicleRequest,
} from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { VersionConflictException } from "../access/exceptions";
import { AuditService } from "../audit/audit.service";
import type { CrmMeta } from "../crm/crm-common";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { catalogKey, CatalogAccessService, supplierNotAvailable } from "./catalog-access.service";
import { catalogBusinessRule, lockVehicle, shareSupplier } from "./catalog-lock";
import {
  allowedActionsOf,
  VEHICLE_DETAIL_INCLUDE,
  VEHICLE_SUMMARY_INCLUDE,
  vehicleDetailOf,
  vehicleSummaryOf,
  type VehicleDetailRow,
} from "./catalog-views";

export interface VehicleListPage {
  items: VehicleSummary[];
  page: number;
  pageSize: number;
  total: number;
}

/** The stored fields a PATCH can change. */
const UPDATABLE_FIELDS = [
  "supplierId",
  "name",
  "vehicleType",
  "seats",
  "luggageCapacity",
  "airConditioned",
  "baseCity",
  "operatingCities",
  "registrationNumber",
  "description",
  "internalNotes",
] as const;
type VehicleField = (typeof UPDATABLE_FIELDS)[number];
type VehicleValues = Record<VehicleField, unknown>;

function valuesOf(r: VehicleDetailRow): VehicleValues {
  return {
    supplierId: r.supplierId,
    name: r.name,
    vehicleType: r.vehicleType,
    seats: r.seats,
    luggageCapacity: r.luggageCapacity,
    airConditioned: r.airConditioned,
    baseCity: r.baseCity,
    operatingCities: r.operatingCities,
    registrationNumber: r.registrationNumber,
    description: r.description,
    internalNotes: r.internalNotes,
  };
}

/** The stored values after a PATCH: each field of the request wins, null clears, absent keeps. */
function mergeValues(cur: VehicleDetailRow, b: UpdateVehicleRequest): VehicleValues {
  const base = valuesOf(cur);
  const pick = (stored: VehicleField, requested: unknown): unknown =>
    requested === undefined ? base[stored] : requested;
  return {
    supplierId: pick("supplierId", b.supplierId),
    name: pick("name", b.name),
    vehicleType: pick("vehicleType", b.vehicleType),
    seats: pick("seats", b.seats),
    luggageCapacity: pick("luggageCapacity", b.luggageCapacity),
    airConditioned: pick("airConditioned", b.airConditioned),
    baseCity: pick("baseCity", b.baseCity),
    operatingCities: pick("operatingCities", b.operatingCities),
    registrationNumber: pick("registrationNumber", b.registrationNumber),
    description: pick("description", b.description),
    internalNotes: pick("internalNotes", b.internalNotes),
  };
}

function sortOrder(sort: VehicleListQuery["sort"]): Prisma.VehicleOrderByWithRelationInput[] {
  if (sort === "-updatedAt") return [{ updatedAt: "desc" }, { id: "asc" }];
  return [{ name: "asc" }, { id: "asc" }];
}

@Injectable()
export class VehiclesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CatalogAccessService) private readonly access: CatalogAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(p: Principal, q: VehicleListQuery): Promise<VehicleListPage> {
    const scope = await this.access.vehicleListWhere<Prisma.VehicleWhereInput>(
      p,
      catalogKey("vehicle", "view"),
    );
    const filters: Prisma.VehicleWhereInput[] = [scope];
    if (!q.includeArchived) filters.push({ archivedAt: null });
    if (q.q) {
      filters.push({
        OR: [
          { name: { contains: q.q, mode: "insensitive" } },
          { baseCity: { contains: q.q, mode: "insensitive" } },
        ],
      });
    }
    if (q.city) {
      filters.push({
        OR: [
          { baseCity: { equals: q.city, mode: "insensitive" } },
          { operatingCities: { has: q.city } },
        ],
      });
    }
    if (q.vehicleType) filters.push({ vehicleType: q.vehicleType });
    if (q.minSeats) filters.push({ seats: { gte: q.minSeats } });
    if (q.supplierId) filters.push({ supplierId: q.supplierId });
    const where: Prisma.VehicleWhereInput = { AND: filters };
    const [total, rows] = await Promise.all([
      this.prisma.vehicle.count({ where }),
      this.prisma.vehicle.findMany({
        where,
        include: VEHICLE_SUMMARY_INCLUDE,
        orderBy: sortOrder(q.sort),
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map((r) => vehicleSummaryOf(r)),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async get(p: Principal, id: string): Promise<VehicleDetail> {
    const row = await this.loadScoped(p, catalogKey("vehicle", "view"), id);
    return this.toDetail(p, row);
  }

  async create(p: Principal, b: CreateVehicleRequest, meta: CrmMeta): Promise<VehicleDetail> {
    // The owner is the creator; the department is the creator's primary department.
    const creator = await this.prisma.employee.findFirstOrThrow({
      where: { id: p.employeeId, organizationId: p.organizationId },
      select: { id: true, primaryDepartmentId: true },
    });
    const row = await this.prisma.$transaction(async (tx) => {
      await shareSupplier(tx, p.organizationId, b.supplierId);
      const sup = await tx.supplier.findFirst({
        where: { id: b.supplierId, organizationId: p.organizationId },
        select: {
          id: true,
          organizationId: true,
          category: true,
          archivedAt: true,
          ownerId: true,
          createdById: true,
          departmentId: true,
        },
      });
      if (!(await this.access.linkableVendor(p, sup))) throw supplierNotAvailable();

      const created = await tx.vehicle.create({
        data: {
          organizationId: p.organizationId,
          supplierId: b.supplierId,
          name: b.name,
          vehicleType: b.vehicleType,
          seats: b.seats,
          luggageCapacity: b.luggageCapacity ?? null,
          airConditioned: b.airConditioned,
          baseCity: b.baseCity,
          operatingCities: b.operatingCities,
          registrationNumber: b.registrationNumber ?? null,
          description: b.description ?? null,
          internalNotes: b.internalNotes ?? null,
          ownerId: p.employeeId,
          createdById: p.employeeId,
          departmentId: creator.primaryDepartmentId,
        },
        select: { id: true },
      });
      await this.audit.record(tx, {
        ...this.auditBase(p, meta),
        action: "VEHICLE_CREATED",
        entityType: "Vehicle",
        entityId: created.id,
        after: {
          supplierId: b.supplierId,
          ownerId: p.employeeId,
          departmentId: creator.primaryDepartmentId,
        } as Prisma.InputJsonObject,
      });
      return this.loadInTx(tx, p.organizationId, created.id);
    });
    return this.toDetail(p, row);
  }

  async update(
    p: Principal,
    id: string,
    b: UpdateVehicleRequest,
    meta: CrmMeta,
  ): Promise<VehicleDetail> {
    await this.loadScoped(p, catalogKey("vehicle", "edit"), id);
    const row = await this.prisma.$transaction(async (tx) => {
      const lock = await lockVehicle(tx, p.organizationId, id);
      if (lock.archivedAt !== null) {
        throw catalogBusinessRule("record_archived", "Restore the vehicle before changing it");
      }
      const cur = await this.loadInTx(tx, p.organizationId, id);
      if (b.expectedVersion !== cur.version) {
        throw new VersionConflictException(String(cur.version));
      }

      const next = mergeValues(cur, b);
      const before = valuesOf(cur);
      const changed = UPDATABLE_FIELDS.filter(
        (f) => JSON.stringify(before[f]) !== JSON.stringify(next[f]),
      );
      // A request that changes nothing writes nothing (the version is not bumped).
      if (changed.length === 0) return cur;

      if (changed.includes("supplierId")) {
        const supplierId = next.supplierId as string;
        await shareSupplier(tx, p.organizationId, supplierId);
        const sup = await tx.supplier.findFirst({
          where: { id: supplierId, organizationId: p.organizationId },
          select: {
            id: true,
            organizationId: true,
            category: true,
            archivedAt: true,
            ownerId: true,
            createdById: true,
            departmentId: true,
          },
        });
        if (!(await this.access.linkableVendor(p, sup))) throw supplierNotAvailable();
      }

      const patch: Record<string, unknown> = {};
      for (const f of changed) patch[f] = next[f];
      const res = await tx.vehicle.updateMany({
        where: {
          id,
          organizationId: p.organizationId,
          version: b.expectedVersion,
          archivedAt: null,
        },
        data: { ...patch, version: { increment: 1 } } as Prisma.VehicleUncheckedUpdateManyInput,
      });
      if (res.count === 0) throw new VersionConflictException(String(lock.version));
      const loaded = await this.loadInTx(tx, p.organizationId, id);
      await this.audit.record(tx, {
        ...this.auditBase(p, meta),
        action: "VEHICLE_UPDATED",
        entityType: "Vehicle",
        entityId: id,
        after: { changedFields: changed } as Prisma.InputJsonObject,
      });
      return loaded;
    });
    return this.toDetail(p, row);
  }

  async archive(p: Principal, id: string, reason: string, meta: CrmMeta): Promise<VehicleDetail> {
    await this.loadScoped(p, catalogKey("vehicle", "delete"), id);
    return this.setArchived(p, id, true, reason, meta);
  }

  async restore(p: Principal, id: string, reason: string, meta: CrmMeta): Promise<VehicleDetail> {
    await this.loadScoped(p, catalogKey("vehicle", "delete"), id);
    return this.setArchived(p, id, false, reason, meta);
  }

  private async setArchived(
    p: Principal,
    id: string,
    archive: boolean,
    reason: string,
    meta: CrmMeta,
  ): Promise<VehicleDetail> {
    const row = await this.prisma.$transaction(async (tx) => {
      const lock = await lockVehicle(tx, p.organizationId, id);
      if (archive && lock.archivedAt !== null) {
        throw catalogBusinessRule("already_archived", "The vehicle is already archived");
      }
      if (!archive && lock.archivedAt === null) {
        throw catalogBusinessRule("not_archived", "The vehicle is not archived");
      }
      if (!archive) {
        // A vehicle comes back only while its supplier is active (the share lock holds that state).
        await shareSupplier(tx, p.organizationId, lock.supplierId);
        const sup = await tx.supplier.findFirst({
          where: { id: lock.supplierId, organizationId: p.organizationId },
          select: { archivedAt: true },
        });
        if (!sup || sup.archivedAt !== null) {
          throw catalogBusinessRule("supplier_archived", "Restore the supplier before the vehicle");
        }
      }
      const res = await tx.vehicle.updateMany({
        where: { id, organizationId: p.organizationId, archivedAt: archive ? null : { not: null } },
        data: { archivedAt: archive ? new Date() : null, version: { increment: 1 } },
      });
      if (res.count === 0) throw new VersionConflictException(String(lock.version));
      const loaded = await this.loadInTx(tx, p.organizationId, id);
      await this.audit.record(tx, {
        ...this.auditBase(p, meta),
        action: archive ? "VEHICLE_ARCHIVED" : "VEHICLE_RESTORED",
        entityType: "Vehicle",
        entityId: id,
        before: { archived: !archive } as Prisma.InputJsonObject,
        after: { archived: archive } as Prisma.InputJsonObject,
        reason,
      });
      return loaded;
    });
    return this.toDetail(p, row);
  }

  /** The detail view for one caller: allowedActions follow the caller's scope and archived state. */
  private async toDetail(p: Principal, row: VehicleDetailRow): Promise<VehicleDetail> {
    const allowed = allowedActionsOf(row, {
      edit: await this.access.vehicleCanAccess(p, catalogKey("vehicle", "edit"), row),
      remove: await this.access.vehicleCanAccess(p, catalogKey("vehicle", "delete"), row),
    });
    return vehicleDetailOf(row, allowed);
  }

  /** Loads one vehicle the caller may act on with `key`; anything else is the standard 404. */
  private async loadScoped(
    p: Principal,
    key: ReturnType<typeof catalogKey>,
    id: string,
  ): Promise<VehicleDetailRow> {
    const row = await this.prisma.vehicle.findFirst({
      where: { id, organizationId: p.organizationId },
      include: VEHICLE_DETAIL_INCLUDE,
    });
    if (!row || !(await this.access.vehicleCanAccess(p, key, row))) throw new NotFoundException();
    return row;
  }

  /** The row of one vehicle, read inside the caller's transaction (after its lock). */
  private async loadInTx(tx: Tx, organizationId: string, id: string): Promise<VehicleDetailRow> {
    return tx.vehicle.findUniqueOrThrow({
      where: { id, organizationId },
      include: VEHICLE_DETAIL_INCLUDE,
    });
  }

  private auditBase(p: Principal, meta: CrmMeta) {
    return {
      organizationId: p.organizationId,
      actorUserId: p.userId,
      actorIp: meta.ip,
      requestId: meta.requestId,
    };
  }
}
