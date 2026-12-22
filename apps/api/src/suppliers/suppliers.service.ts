/**
 * Supplier directory (SUP-1-BE, D-027, D-056, D-073). One service for the three route families; the
 * family is a parameter on every call and decides the categories, the permission module and the
 * record scope.
 *
 * - Every decision goes through SupplierAccessService (organisation, family category, record scope).
 * - Every mutation: scoped load → transaction (lock FOR UPDATE, archived check, version check, write,
 *   AuditLog row) → view. The audit row commits or rolls back with the change.
 * - Audit rows carry ids, the category, changed field names and GST status/verification codes only:
 *   never contact data or notes.
 * - A change to gstStatus, gstin or gstStateCode resets a VERIFIED registration to UNVERIFIED.
 */
import { Inject, Injectable } from "@nestjs/common";
import {
  SUPPLIER_CATEGORY_NOT_IN_FAMILY,
  supplierTaxIssues,
  type CreateSupplierRequest,
  type SupplierDetail,
  type SupplierFamily,
  type SupplierListQuery,
  type SupplierSummary,
  type UpdateSupplierRequest,
} from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { InvalidInputException, VersionConflictException } from "../access/exceptions";
import { AuditService } from "../audit/audit.service";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import type { CrmMeta } from "../crm/crm-common";
import {
  familyCategories,
  familyKey,
  SupplierAccessService,
  SUPPLIER_ROW_INCLUDE,
  type SupplierRow,
} from "./supplier-access.service";
import { lockSupplier, lockSupplierActive, supplierBusinessRule } from "./supplier-lock";
import {
  allowedActionsOf,
  detailOf,
  summaryOf,
  type SupplierAllowedAction,
} from "./supplier-views";

export interface SupplierListPage {
  items: SupplierSummary[];
  page: number;
  pageSize: number;
  total: number;
}

type GstStatus = "REGISTERED" | "UNREGISTERED" | "UNKNOWN";

/** The stored fields a PATCH can change (the request names phone/whatsapp; the row stores *E164). */
const UPDATABLE_FIELDS = [
  "name",
  "legalName",
  "contactName",
  "phoneE164",
  "whatsappE164",
  "email",
  "city",
  "stateCode",
  "country",
  "gstStatus",
  "gstin",
  "gstStateCode",
  "notes",
] as const;
type UpdatableField = (typeof UPDATABLE_FIELDS)[number];

/** The registration fields: a change to any of them resets the verification (D-056). */
const GST_FIELDS: readonly UpdatableField[] = ["gstStatus", "gstin", "gstStateCode"];

type Values = Record<UpdatableField, string | null>;

function valuesOf(r: SupplierRow): Values {
  return {
    name: r.name,
    legalName: r.legalName,
    contactName: r.contactName,
    phoneE164: r.phoneE164,
    whatsappE164: r.whatsappE164,
    email: r.email,
    city: r.city,
    stateCode: r.stateCode,
    country: r.country,
    gstStatus: r.gstStatus,
    gstin: r.gstin,
    gstStateCode: r.gstStateCode,
    notes: r.notes,
  };
}

/** The stored values after a PATCH: each field of the request wins, null clears, absent keeps. */
function mergeValues(cur: SupplierRow, b: UpdateSupplierRequest): Values {
  const base = valuesOf(cur);
  const pick = <K extends UpdatableField>(stored: K, requested: unknown): Values[K] =>
    requested === undefined ? base[stored] : (requested as Values[K]);
  return {
    name: pick("name", b.name),
    legalName: pick("legalName", b.legalName),
    contactName: pick("contactName", b.contactName),
    phoneE164: pick("phoneE164", b.phone),
    whatsappE164: pick("whatsappE164", b.whatsapp),
    email: pick("email", b.email),
    city: pick("city", b.city),
    stateCode: pick("stateCode", b.stateCode),
    country: pick("country", b.country),
    gstStatus: pick("gstStatus", b.gstStatus),
    gstin: pick("gstin", b.gstin),
    gstStateCode: pick("gstStateCode", b.gstStateCode),
    notes: pick("notes", b.notes),
  };
}

function taxInvalid(issues: { path: string; message: string }[]): InvalidInputException {
  return new InvalidInputException(
    issues.map((i) => ({ path: i.path, code: "invalid", message: i.message })),
  );
}

function sortOrder(sort: SupplierListQuery["sort"]): Prisma.SupplierOrderByWithRelationInput[] {
  if (sort === "-updatedAt") return [{ updatedAt: "desc" }, { id: "asc" }];
  return [{ name: "asc" }, { id: "asc" }];
}

@Injectable()
export class SuppliersService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SupplierAccessService) private readonly access: SupplierAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(
    p: Principal,
    family: SupplierFamily,
    q: SupplierListQuery,
  ): Promise<SupplierListPage> {
    const familyCats = familyCategories(family);
    // A category outside the family narrows to nothing: an empty page, nothing disclosed.
    const cats = q.category ? familyCats.filter((c) => c === q.category) : [...familyCats];
    const filters: Prisma.SupplierWhereInput[] = [
      await this.access.listWhere(p, family, familyKey(family, "view")),
      { category: { in: cats } },
    ];
    if (q.gstVerification) filters.push({ gstVerification: q.gstVerification });
    if (!q.includeArchived) filters.push({ archivedAt: null });
    if (q.q) {
      filters.push({
        OR: [
          { name: { contains: q.q, mode: "insensitive" } },
          { legalName: { contains: q.q, mode: "insensitive" } },
        ],
      });
    }
    const where: Prisma.SupplierWhereInput = { AND: filters };
    const [total, rows] = await Promise.all([
      this.prisma.supplier.count({ where }),
      this.prisma.supplier.findMany({
        where,
        include: SUPPLIER_ROW_INCLUDE,
        orderBy: sortOrder(q.sort),
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map((r) => summaryOf(r)),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async get(p: Principal, family: SupplierFamily, id: string): Promise<SupplierDetail> {
    const row = await this.access.loadScoped(p, family, familyKey(family, "view"), id);
    return this.toDetail(p, family, row);
  }

  async create(
    p: Principal,
    family: SupplierFamily,
    b: CreateSupplierRequest,
    meta: CrmMeta,
  ): Promise<SupplierDetail> {
    if (!familyCategories(family).includes(b.category)) {
      throw new InvalidInputException([
        {
          path: "category",
          code: SUPPLIER_CATEGORY_NOT_IN_FAMILY,
          message: "This category belongs to another supplier list",
        },
      ]);
    }
    const issues = supplierTaxIssues(b);
    if (issues.length > 0) throw taxInvalid(issues);

    // The owner is the creator; the department is the creator's primary department.
    const creator = await this.prisma.employee.findFirstOrThrow({
      where: { id: p.employeeId, organizationId: p.organizationId },
      select: { id: true, primaryDepartmentId: true },
    });
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.supplier.create({
        data: {
          organizationId: p.organizationId,
          category: b.category,
          name: b.name,
          legalName: b.legalName ?? null,
          contactName: b.contactName ?? null,
          phoneE164: b.phone ?? null,
          whatsappE164: b.whatsapp ?? null,
          email: b.email ?? null,
          city: b.city ?? null,
          stateCode: b.stateCode ?? null,
          country: b.country,
          gstStatus: b.gstStatus,
          gstin: b.gstin ?? null,
          gstStateCode: b.gstStateCode ?? null,
          gstVerification: "UNVERIFIED",
          notes: b.notes ?? null,
          ownerId: p.employeeId,
          createdById: p.employeeId,
          departmentId: creator.primaryDepartmentId,
        },
        select: { id: true },
      });
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "SUPPLIER_CREATED",
        entityType: "Supplier",
        entityId: created.id,
        after: {
          category: b.category,
          ownerId: p.employeeId,
          departmentId: creator.primaryDepartmentId,
          gstStatus: b.gstStatus,
          gstVerification: "UNVERIFIED",
        } as Prisma.InputJsonObject,
      });
      return this.loadInTx(tx, p.organizationId, created.id);
    });
    return this.toDetail(p, family, row);
  }

  async update(
    p: Principal,
    family: SupplierFamily,
    id: string,
    b: UpdateSupplierRequest,
    meta: CrmMeta,
  ): Promise<SupplierDetail> {
    await this.access.loadScoped(p, family, familyKey(family, "edit"), id);
    const row = await this.prisma.$transaction(async (tx) => {
      const lock = await lockSupplierActive(tx, p.organizationId, family, id);
      const cur = await this.loadInTx(tx, p.organizationId, lock.id);
      if (b.expectedVersion !== cur.version)
        throw new VersionConflictException(String(cur.version));

      const next = mergeValues(cur, b);
      const issues = supplierTaxIssues({
        country: next.country ?? undefined,
        stateCode: next.stateCode,
        gstStatus: next.gstStatus as GstStatus,
        gstin: next.gstin,
        gstStateCode: next.gstStateCode,
      });
      if (issues.length > 0) throw taxInvalid(issues);

      const before = valuesOf(cur);
      const changed = UPDATABLE_FIELDS.filter((f) => before[f] !== next[f]);
      // A request that changes nothing writes nothing (the version is not bumped).
      if (changed.length === 0) return cur;

      const gstChanged = changed.some((f) => GST_FIELDS.includes(f));
      const resetVerification = gstChanged && cur.gstVerification === "VERIFIED";
      const patch: Record<string, unknown> = {};
      for (const f of changed) patch[f] = next[f];
      if (gstChanged) {
        patch.gstVerification = "UNVERIFIED";
        patch.gstVerifiedAt = null;
        patch.gstVerifiedById = null;
      }
      const res = await tx.supplier.updateMany({
        where: { id, organizationId: p.organizationId, version: b.expectedVersion },
        data: { ...patch, version: { increment: 1 } } as Prisma.SupplierUncheckedUpdateManyInput,
      });
      if (res.count === 0) throw new VersionConflictException(String(lock.version));
      const loaded = await this.loadInTx(tx, p.organizationId, id);
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "SUPPLIER_UPDATED",
        entityType: "Supplier",
        entityId: id,
        after: { changedFields: changed } as Prisma.InputJsonObject,
      });
      if (resetVerification) {
        await this.audit.record(tx, {
          organizationId: p.organizationId,
          actorUserId: p.userId,
          actorIp: meta.ip,
          requestId: meta.requestId,
          action: "SUPPLIER_GST_UNVERIFIED",
          entityType: "Supplier",
          entityId: id,
          before: { gstVerification: "VERIFIED" },
          after: { gstStatus: next.gstStatus, gstVerification: "UNVERIFIED" },
        });
      }
      return loaded;
    });
    return this.toDetail(p, family, row);
  }

  async archive(
    p: Principal,
    family: SupplierFamily,
    id: string,
    reason: string,
    meta: CrmMeta,
  ): Promise<SupplierDetail> {
    await this.access.loadScoped(p, family, familyKey(family, "delete"), id);
    return this.setArchived(p, family, id, true, reason, meta);
  }

  async restore(
    p: Principal,
    family: SupplierFamily,
    id: string,
    reason: string,
    meta: CrmMeta,
  ): Promise<SupplierDetail> {
    await this.access.loadScoped(p, family, familyKey(family, "delete"), id);
    return this.setArchived(p, family, id, false, reason, meta);
  }

  /**
   * Verifies (`verified: true`, REGISTERED suppliers only) or withdraws the verification of the
   * registration. A request that changes nothing writes nothing.
   */
  async setGstVerification(
    p: Principal,
    family: SupplierFamily,
    id: string,
    b: { expectedVersion: number; verified: boolean; reason: string },
    meta: CrmMeta,
  ): Promise<SupplierDetail> {
    await this.access.loadScoped(p, family, familyKey(family, "approve"), id);
    const row = await this.prisma.$transaction(async (tx) => {
      const lock = await lockSupplierActive(tx, p.organizationId, family, id);
      const cur = await this.loadInTx(tx, p.organizationId, lock.id);
      if (b.expectedVersion !== cur.version)
        throw new VersionConflictException(String(cur.version));
      if (b.verified && cur.gstStatus !== "REGISTERED") {
        throw supplierBusinessRule(
          "gst_not_registered",
          "Only a registered supplier can be verified",
        );
      }
      const target = b.verified ? "VERIFIED" : "UNVERIFIED";
      if (cur.gstVerification === target) return cur;

      const verification = b.verified
        ? {
            gstVerification: "VERIFIED" as const,
            gstVerifiedAt: new Date(),
            gstVerifiedById: p.employeeId,
          }
        : { gstVerification: "UNVERIFIED" as const, gstVerifiedAt: null, gstVerifiedById: null };
      const res = await tx.supplier.updateMany({
        where: { id, organizationId: p.organizationId, version: b.expectedVersion },
        data: { ...verification, version: { increment: 1 } },
      });
      if (res.count === 0) throw new VersionConflictException(String(lock.version));
      const loaded = await this.loadInTx(tx, p.organizationId, id);
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: b.verified ? "SUPPLIER_GST_VERIFIED" : "SUPPLIER_GST_UNVERIFIED",
        entityType: "Supplier",
        entityId: id,
        before: { gstVerification: cur.gstVerification },
        after: { gstStatus: cur.gstStatus, gstVerification: target },
        reason: b.reason,
      });
      return loaded;
    });
    return this.toDetail(p, family, row);
  }

  private async setArchived(
    p: Principal,
    family: SupplierFamily,
    id: string,
    archive: boolean,
    reason: string,
    meta: CrmMeta,
  ): Promise<SupplierDetail> {
    const row = await this.prisma.$transaction(async (tx) => {
      // Restore is allowed on an archived supplier, so only the family and organisation are checked.
      const lock = await lockSupplier(tx, p.organizationId, family, id);
      if (archive && lock.archivedAt !== null) {
        throw supplierBusinessRule("already_archived", "The supplier is already archived");
      }
      if (!archive && lock.archivedAt === null) {
        throw supplierBusinessRule("not_archived", "The supplier is not archived");
      }
      const res = await tx.supplier.updateMany({
        where: { id, organizationId: p.organizationId, archivedAt: archive ? null : { not: null } },
        data: { archivedAt: archive ? new Date() : null, version: { increment: 1 } },
      });
      if (res.count === 0) throw new VersionConflictException(String(lock.version));
      const loaded = await this.loadInTx(tx, p.organizationId, id);
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: archive ? "SUPPLIER_ARCHIVED" : "SUPPLIER_RESTORED",
        entityType: "Supplier",
        entityId: id,
        before: { archived: !archive },
        after: { archived: archive },
        reason,
      });
      return loaded;
    });
    return this.toDetail(p, family, row);
  }

  /** The detail view for one caller: allowedActions follow the caller's scope and archived state. */
  async toDetail(p: Principal, family: SupplierFamily, row: SupplierRow): Promise<SupplierDetail> {
    const allowed: SupplierAllowedAction[] = allowedActionsOf(row, {
      edit: await this.access.canAccess(p, family, familyKey(family, "edit"), row),
      remove: await this.access.canAccess(p, family, familyKey(family, "delete"), row),
      approve: await this.access.canAccess(p, family, familyKey(family, "approve"), row),
    });
    return detailOf(row, allowed);
  }

  /** The row of one supplier, read inside the caller's transaction (after its lock). */
  private async loadInTx(tx: Tx, organizationId: string, id: string): Promise<SupplierRow> {
    return tx.supplier.findUniqueOrThrow({
      where: { id, organizationId },
      include: SUPPLIER_ROW_INCLUDE,
    });
  }
}
