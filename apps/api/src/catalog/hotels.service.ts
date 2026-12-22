/**
 * Hotel management (ENG-1-BE, D-074). Every decision goes through CatalogAccessService (organisation,
 * record scope of the `hotels.*` key, supplier link). Every mutation: scoped load → transaction
 * (row lock FOR UPDATE, archived check, version check, supplier link check, write, AuditLog row) →
 * view. The audit row commits or rolls back with the change. Audit rows carry ids, the supplier id
 * and changed field names only: never contacts, notes or descriptions.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  type CreateHotelRequest,
  type HotelDetail,
  type HotelListQuery,
  type HotelSummary,
  type UpdateHotelRequest,
} from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { VersionConflictException } from "../access/exceptions";
import { AuditService } from "../audit/audit.service";
import type { CrmMeta } from "../crm/crm-common";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { catalogKey, CatalogAccessService, supplierNotAvailable } from "./catalog-access.service";
import { catalogBusinessRule, lockHotel, shareSupplier } from "./catalog-lock";
import {
  allowedActionsOf,
  HOTEL_DETAIL_INCLUDE,
  hotelDetailOf,
  hotelSummaryOf,
  type HotelDetailRow,
  HOTEL_SUMMARY_INCLUDE,
} from "./catalog-views";

export interface HotelListPage {
  items: HotelSummary[];
  page: number;
  pageSize: number;
  total: number;
}

/** The stored fields a PATCH can change. */
const UPDATABLE_FIELDS = [
  "supplierId",
  "name",
  "starCategory",
  "addressLine",
  "city",
  "stateCode",
  "country",
  "contactPhoneE164",
  "contactEmail",
  "checkInTime",
  "checkOutTime",
  "description",
  "amenities",
  "mealPlans",
  "internalNotes",
] as const;
type HotelField = (typeof UPDATABLE_FIELDS)[number];
type HotelValues = Record<HotelField, unknown>;

function valuesOf(r: HotelDetailRow): HotelValues {
  return {
    supplierId: r.supplierId,
    name: r.name,
    starCategory: r.starCategory,
    addressLine: r.addressLine,
    city: r.city,
    stateCode: r.stateCode,
    country: r.country,
    contactPhoneE164: r.contactPhoneE164,
    contactEmail: r.contactEmail,
    checkInTime: r.checkInTime,
    checkOutTime: r.checkOutTime,
    description: r.description,
    amenities: r.amenities,
    mealPlans: r.mealPlans,
    internalNotes: r.internalNotes,
  };
}

/** The stored values after a PATCH: each field of the request wins, null clears, absent keeps. */
function mergeValues(cur: HotelDetailRow, b: UpdateHotelRequest): HotelValues {
  const base = valuesOf(cur);
  const pick = (stored: HotelField, requested: unknown): unknown =>
    requested === undefined ? base[stored] : requested;
  return {
    supplierId: pick("supplierId", b.supplierId),
    name: pick("name", b.name),
    starCategory: pick("starCategory", b.starCategory),
    addressLine: pick("addressLine", b.addressLine),
    city: pick("city", b.city),
    stateCode: pick("stateCode", b.stateCode),
    country: pick("country", b.country),
    contactPhoneE164: pick("contactPhoneE164", b.contactPhone),
    contactEmail: pick("contactEmail", b.contactEmail),
    checkInTime: pick("checkInTime", b.checkInTime),
    checkOutTime: pick("checkOutTime", b.checkOutTime),
    description: pick("description", b.description),
    amenities: pick("amenities", b.amenities),
    mealPlans: pick("mealPlans", b.mealPlans),
    internalNotes: pick("internalNotes", b.internalNotes),
  };
}

function sortOrder(sort: HotelListQuery["sort"]): Prisma.HotelOrderByWithRelationInput[] {
  if (sort === "-updatedAt") return [{ updatedAt: "desc" }, { id: "asc" }];
  return [{ name: "asc" }, { id: "asc" }];
}

@Injectable()
export class HotelsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CatalogAccessService) private readonly access: CatalogAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(p: Principal, q: HotelListQuery): Promise<HotelListPage> {
    const scope = await this.access.hotelListWhere<Prisma.HotelWhereInput>(
      p,
      catalogKey("hotel", "view"),
    );
    const filters: Prisma.HotelWhereInput[] = [scope];
    if (!q.includeArchived) filters.push({ archivedAt: null });
    if (q.q) {
      filters.push({
        OR: [
          { name: { contains: q.q, mode: "insensitive" } },
          { city: { contains: q.q, mode: "insensitive" } },
        ],
      });
    }
    if (q.city) filters.push({ city: { equals: q.city, mode: "insensitive" } });
    if (q.starCategory) filters.push({ starCategory: q.starCategory });
    if (q.supplierId) filters.push({ supplierId: q.supplierId });
    const where: Prisma.HotelWhereInput = { AND: filters };
    const [total, rows] = await Promise.all([
      this.prisma.hotel.count({ where }),
      this.prisma.hotel.findMany({
        where,
        include: HOTEL_SUMMARY_INCLUDE,
        orderBy: sortOrder(q.sort),
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map((r) => hotelSummaryOf(r)),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async get(p: Principal, id: string): Promise<HotelDetail> {
    const row = await this.loadScoped(p, catalogKey("hotel", "view"), id);
    return this.toDetail(p, row);
  }

  async create(p: Principal, b: CreateHotelRequest, meta: CrmMeta): Promise<HotelDetail> {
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
          organizationId: true,
          category: true,
          archivedAt: true,
          ownerId: true,
          createdById: true,
          departmentId: true,
        },
      });
      if (!this.access.linkableSupplier(p, "hotel", sup)) throw supplierNotAvailable();

      const created = await tx.hotel.create({
        data: {
          organizationId: p.organizationId,
          supplierId: b.supplierId,
          name: b.name,
          starCategory: b.starCategory ?? null,
          addressLine: b.addressLine ?? null,
          city: b.city,
          stateCode: b.stateCode ?? null,
          country: b.country,
          contactPhoneE164: b.contactPhone ?? null,
          contactEmail: b.contactEmail ?? null,
          checkInTime: b.checkInTime ?? null,
          checkOutTime: b.checkOutTime ?? null,
          description: b.description ?? null,
          amenities: b.amenities,
          mealPlans: b.mealPlans,
          internalNotes: b.internalNotes ?? null,
          ownerId: p.employeeId,
          createdById: p.employeeId,
          departmentId: creator.primaryDepartmentId,
        },
        select: { id: true },
      });
      await this.audit.record(tx, {
        ...this.auditBase(p, meta),
        action: "HOTEL_CREATED",
        entityType: "Hotel",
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
    b: UpdateHotelRequest,
    meta: CrmMeta,
  ): Promise<HotelDetail> {
    await this.loadScoped(p, catalogKey("hotel", "edit"), id);
    const row = await this.prisma.$transaction(async (tx) => {
      const lock = await lockHotel(tx, p.organizationId, id);
      if (lock.archivedAt !== null) {
        throw catalogBusinessRule("record_archived", "Restore the hotel before changing it");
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
            organizationId: true,
            category: true,
            archivedAt: true,
            ownerId: true,
            createdById: true,
            departmentId: true,
          },
        });
        if (!this.access.linkableSupplier(p, "hotel", sup)) throw supplierNotAvailable();
      }

      const patch: Record<string, unknown> = {};
      for (const f of changed) patch[f] = next[f];
      const res = await tx.hotel.updateMany({
        where: {
          id,
          organizationId: p.organizationId,
          version: b.expectedVersion,
          archivedAt: null,
        },
        data: { ...patch, version: { increment: 1 } } as Prisma.HotelUncheckedUpdateManyInput,
      });
      if (res.count === 0) throw new VersionConflictException(String(lock.version));
      const loaded = await this.loadInTx(tx, p.organizationId, id);
      await this.audit.record(tx, {
        ...this.auditBase(p, meta),
        action: "HOTEL_UPDATED",
        entityType: "Hotel",
        entityId: id,
        after: { changedFields: changed } as Prisma.InputJsonObject,
      });
      return loaded;
    });
    return await this.toDetail(p, row);
  }

  async archive(p: Principal, id: string, reason: string, meta: CrmMeta): Promise<HotelDetail> {
    await this.loadScoped(p, catalogKey("hotel", "delete"), id);
    return this.setArchived(p, id, true, reason, meta);
  }

  async restore(p: Principal, id: string, reason: string, meta: CrmMeta): Promise<HotelDetail> {
    await this.loadScoped(p, catalogKey("hotel", "delete"), id);
    return this.setArchived(p, id, false, reason, meta);
  }

  private async setArchived(
    p: Principal,
    id: string,
    archive: boolean,
    reason: string,
    meta: CrmMeta,
  ): Promise<HotelDetail> {
    const row = await this.prisma.$transaction(async (tx) => {
      const lock = await lockHotel(tx, p.organizationId, id);
      if (archive && lock.archivedAt !== null) {
        throw catalogBusinessRule("already_archived", "The hotel is already archived");
      }
      if (!archive && lock.archivedAt === null) {
        throw catalogBusinessRule("not_archived", "The hotel is not archived");
      }
      if (!archive) {
        // A hotel comes back only while its supplier is active (the share lock holds that state).
        await shareSupplier(tx, p.organizationId, lock.supplierId);
        const sup = await tx.supplier.findFirst({
          where: { id: lock.supplierId, organizationId: p.organizationId },
          select: { archivedAt: true },
        });
        if (!sup || sup.archivedAt !== null) {
          throw catalogBusinessRule("supplier_archived", "Restore the supplier before the hotel");
        }
      }
      const res = await tx.hotel.updateMany({
        where: { id, organizationId: p.organizationId, archivedAt: archive ? null : { not: null } },
        data: { archivedAt: archive ? new Date() : null, version: { increment: 1 } },
      });
      if (res.count === 0) throw new VersionConflictException(String(lock.version));
      const loaded = await this.loadInTx(tx, p.organizationId, id);
      await this.audit.record(tx, {
        ...this.auditBase(p, meta),
        action: archive ? "HOTEL_ARCHIVED" : "HOTEL_RESTORED",
        entityType: "Hotel",
        entityId: id,
        before: { archived: !archive } as Prisma.InputJsonObject,
        after: { archived: archive } as Prisma.InputJsonObject,
        reason,
      });
      return loaded;
    });
    return await this.toDetail(p, row);
  }

  /** The detail view for one caller: allowedActions follow the caller's scope and archived state. */
  private async toDetail(p: Principal, row: HotelDetailRow): Promise<HotelDetail> {
    const allowed = allowedActionsOf(row, {
      edit: await this.access.hotelCanAccess(p, catalogKey("hotel", "edit"), row),
      remove: await this.access.hotelCanAccess(p, catalogKey("hotel", "delete"), row),
    });
    return hotelDetailOf(row, allowed);
  }

  /** Loads one hotel the caller may act on with `key`; anything else is the standard 404. */
  private async loadScoped(p: Principal, key: ReturnType<typeof catalogKey>, id: string) {
    const row = await this.prisma.hotel.findFirst({
      where: { id, organizationId: p.organizationId },
      include: HOTEL_DETAIL_INCLUDE,
    });
    if (!row || !(await this.access.hotelCanAccess(p, key, row))) throw new NotFoundException();
    return row;
  }

  /** The row of one hotel, read inside the caller's transaction (after its lock). */
  private async loadInTx(tx: Tx, organizationId: string, id: string): Promise<HotelDetailRow> {
    return tx.hotel.findUniqueOrThrow({
      where: { id, organizationId },
      include: HOTEL_DETAIL_INCLUDE,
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
