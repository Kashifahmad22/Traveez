/**
 * CRM-1 customers CRUD (CRM-1 task 3). Every record decision goes through CustomerAccessService
 * (orchestrator-owned); every phone decision through PhoneRegistry. Each mutation runs in one
 * transaction together with its audit row (one per changed record).
 */
import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import {
  CUSTOMER_TIMELINE_FIELDS,
  EXPORT_MAX_ROWS,
  normalizePhone,
  type CreateCustomerRequest,
  type CustomerDetail,
  type CustomerExportQuery,
  type CustomerListQuery,
  type CustomerSummary,
  type FieldError,
  type UpdateCustomerRequest,
} from "@ghar/contracts";
import { can, type Principal } from "../access/access-core";
import {
  BusinessRuleException,
  InvalidInputException,
  PermissionDeniedException,
  VersionConflictException,
} from "../access/exceptions";
import { ActivityWriter } from "../activity/activity-writer";
import { AuditService } from "../audit/audit.service";
import {
  customerExportCsv,
  exportAuditFilters,
  withinExportLimit,
} from "../crm-management/crm-exports";
import { PrismaService } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import {
  CUSTOMER_ROW_INCLUDE,
  CustomerAccessService,
  type CustomerRow,
} from "./customer-access.service";
import { eligibleOwnerWhere } from "./owner-eligibility";
import { isPhoneUniqueViolation, PhoneRegistry } from "./phone-registry";

/** Request metadata for audit rows (see common/request-meta.ts). */
export interface CustomerMeta {
  ip?: string | undefined;
  requestId?: string | undefined;
}

type PhoneCheck = { path: string; e164: string };

/** Fields the audit diff never reports: identity, concurrency token and timestamps. */
const NOT_AUDITED = new Set(["id", "version", "createdAt", "updatedAt"]);

function primaryPhone(row: CustomerRow): string {
  const primary = row.phones.find((x) => x.isPrimary === true);
  if (!primary) throw new Error(`customer ${row.id} has no primary phone`);
  return primary.phoneE164;
}

function alternatePhones(row: CustomerRow): string[] {
  return row.phones.filter((x) => x.isPrimary !== true).map((x) => x.phoneE164);
}

/** Detail fields of a customer, without allowedActions (also the audit snapshot). */
function detailFields(row: CustomerRow) {
  return {
    id: row.id,
    type: row.type,
    displayName: row.displayName,
    phoneE164: primaryPhone(row),
    alternatePhones: alternatePhones(row),
    email: row.email,
    city: row.city,
    stateCode: row.stateCode,
    country: row.country,
    gstin: row.gstin,
    source: row.source,
    tags: row.tags,
    lifecycle: row.lifecycle,
    archived: row.archivedAt !== null,
    owner: { employeeId: row.owner.id, name: row.owner.name },
    departmentId: row.departmentId,
    createdBy: row.createdBy ? { employeeId: row.createdBy.id, name: row.createdBy.name } : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
  };
}

function summaryOf(row: CustomerRow): CustomerSummary {
  return {
    id: row.id,
    type: row.type,
    displayName: row.displayName,
    phoneE164: primaryPhone(row),
    email: row.email,
    city: row.city,
    lifecycle: row.lifecycle,
    owner: { employeeId: row.owner.id, name: row.owner.name },
    departmentId: row.departmentId,
    tags: row.tags,
    archived: row.archivedAt !== null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Only the keys whose values differ, as before/after objects for the audit row. */
function changedFields(before: Record<string, unknown>, after: Record<string, unknown>) {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const k of Object.keys(before)) {
    if (NOT_AUDITED.has(k)) continue;
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) {
      b[k] = before[k];
      a[k] = after[k];
    }
  }
  return { before: b as Prisma.InputJsonObject, after: a as Prisma.InputJsonObject };
}

/** Timeline field names for an audit diff: phone keys collapse to "phones"; values never leave. */
function timelineFields(diffKeys: readonly string[]) {
  const names = new Set(
    diffKeys.map((k) => (k === "phoneE164" || k === "alternatePhones" ? "phones" : k)),
  );
  return CUSTOMER_TIMELINE_FIELDS.filter((f) => names.has(f));
}

/** The same cross-field rules the request contract applies, re-run on the merged stored values. */
function mergedFieldErrors(m: {
  country: string;
  stateCode: string | null;
  gstin: string | null;
  primary: string;
  alternates: readonly string[];
}): FieldError[] {
  const errors: FieldError[] = [];
  if (m.country !== "IN") {
    if (m.stateCode !== null)
      errors.push({ path: "stateCode", code: "invalid", message: "Only for Indian customers" });
    if (m.gstin !== null)
      errors.push({ path: "gstin", code: "invalid", message: "Only for Indian customers" });
  }
  if (m.gstin !== null && m.stateCode !== null && m.gstin.slice(0, 2) !== m.stateCode) {
    errors.push({ path: "stateCode", code: "invalid", message: "Must match the GSTIN" });
  }
  const seen = new Set([m.primary]);
  m.alternates.forEach((p, i) => {
    if (seen.has(p)) {
      errors.push({
        path: `alternatePhones.${i}`,
        code: "invalid",
        message: "This number is already listed for the customer",
      });
    }
    seen.add(p);
  });
  return errors;
}

function sortOrder(sort: CustomerListQuery["sort"]): Prisma.CustomerOrderByWithRelationInput[] {
  const desc = sort.startsWith("-");
  const field = (desc ? sort.slice(1) : sort) as "displayName" | "createdAt" | "updatedAt";
  return [{ [field]: desc ? "desc" : "asc" }, { id: "asc" }];
}

/** `q`: name or email (case-insensitive), or phone digits once there are at least three. */
function searchWhere(q: string): Prisma.CustomerWhereInput {
  const or: Prisma.CustomerWhereInput[] = [
    { displayName: { contains: q, mode: "insensitive" } },
    { email: { contains: q, mode: "insensitive" } },
  ];
  const digits = q.replace(/\D/g, "");
  if (digits.length >= 3) or.push({ phones: { some: { phoneE164: { contains: digits } } } });
  // A complete number in any accepted spelling (e.g. "098765 43210") matches its E.164 form.
  const e164 = normalizePhone(q);
  if (e164 !== null) or.push({ phones: { some: { phoneE164: e164 } } });
  return { OR: or };
}

/** The list filters of GET /customers and GET /customers/export (the caller's record scope is added by the caller). */
function customerFilters(q: CustomerExportQuery): Prisma.CustomerWhereInput[] {
  const filters: Prisma.CustomerWhereInput[] = [];
  if (q.type) filters.push({ type: q.type });
  if (q.lifecycle) filters.push({ lifecycle: q.lifecycle });
  if (q.ownerEmployeeId) filters.push({ ownerId: q.ownerEmployeeId });
  if (q.departmentId) filters.push({ departmentId: q.departmentId });
  if (q.tag) filters.push({ tags: { has: q.tag } });
  if (!q.includeArchived) filters.push({ archivedAt: null });
  if (q.q) filters.push(searchWhere(q.q));
  return filters;
}

@Injectable()
export class CustomersService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CustomerAccessService) private readonly access: CustomerAccessService,
    @Inject(PhoneRegistry) private readonly registry: PhoneRegistry,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ActivityWriter) private readonly activity: ActivityWriter,
  ) {}

  async list(
    p: Principal,
    q: CustomerListQuery,
  ): Promise<{
    items: CustomerSummary[];
    page: number;
    pageSize: number;
    total: number;
  }> {
    const filters: Prisma.CustomerWhereInput[] = [
      await this.access.listWhere(p, "customers.view"),
      ...customerFilters(q),
    ];
    const where: Prisma.CustomerWhereInput = { AND: filters };

    const [total, rows] = await Promise.all([
      this.prisma.customer.count({ where }),
      this.prisma.customer.findMany({
        where,
        include: CUSTOMER_ROW_INCLUDE,
        orderBy: sortOrder(q.sort),
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return { items: rows.map(summaryOf), page: q.page, pageSize: q.pageSize, total };
  }

  /**
   * GET /customers/export (CRM-6, D-083): the list filters within the caller's view scope, createdAt then
   * id, at most EXPORT_MAX_ROWS rows (422 export_too_large otherwise, nothing written). Audited with the
   * row count and the filters only.
   */
  async exportCsv(
    p: Principal,
    q: CustomerExportQuery,
    meta: CustomerMeta,
  ): Promise<{ csv: string; rowCount: number }> {
    // Both scopes bound an export: what the caller may list AND what the export key reaches (D-083).
    const where: Prisma.CustomerWhereInput = {
      AND: [
        await this.access.listWhere(p, "customers.view"),
        await this.access.listWhere(p, "customers.export"),
        ...customerFilters(q),
      ],
    };
    const rows = withinExportLimit(
      await this.prisma.customer.findMany({
        where,
        include: CUSTOMER_ROW_INCLUDE,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: EXPORT_MAX_ROWS + 1,
      }),
    );
    const csv = customerExportCsv(rows);
    await this.prisma.$transaction((tx) =>
      this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "CUSTOMERS_EXPORTED",
        entityType: "Customer",
        after: { rowCount: rows.length, filters: exportAuditFilters(q) },
      }),
    );
    return { csv, rowCount: rows.length };
  }

  async get(p: Principal, id: string): Promise<CustomerDetail> {
    return this.toDetail(p, await this.access.loadScoped(p, "customers.view", id));
  }

  async create(
    p: Principal,
    b: CreateCustomerRequest,
    meta: CustomerMeta,
  ): Promise<CustomerDetail> {
    const ownerId = b.ownerEmployeeId ?? p.employeeId;
    if (ownerId !== p.employeeId && !can(p, "customers.assign")) {
      throw new PermissionDeniedException("customers.assign");
    }
    // D-064: the creator becomes the owner; the owner rules apply when someone else is named.
    const owner =
      ownerId === p.employeeId
        ? await this.selfAsOwner(p)
        : await this.assignableOwner(p, ownerId, "ownerEmployeeId");

    const phones: PhoneCheck[] = [
      { path: "phone", e164: b.phone },
      ...b.alternatePhones.map((e164, i) => ({ path: `alternatePhones.${i}`, e164 })),
    ];
    // D-066: every number of a new customer is a probe (one unit each), charged before the check.
    this.registry.chargeProbe(
      p,
      phones.map((x) => x.e164),
    );
    const probe = { source: "create", meta } as const;
    await this.registry.assertFree(p, phones, probe);

    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.customer.create({
          data: {
            organizationId: p.organizationId,
            type: b.type,
            displayName: b.displayName,
            email: b.email ?? null,
            city: b.city ?? null,
            stateCode: b.stateCode ?? null,
            country: b.country,
            gstin: b.gstin ?? null,
            source: b.source ?? null,
            tags: b.tags,
            lifecycle: "PROSPECT",
            ownerId: owner.id,
            createdById: p.employeeId,
            departmentId: owner.primaryDepartmentId,
          },
          select: { id: true },
        });
        await this.registry.replace(tx, p.organizationId, created.id, b.phone, b.alternatePhones);
        const loaded = await tx.customer.findUniqueOrThrow({
          where: { id: created.id },
          include: CUSTOMER_ROW_INCLUDE,
        });
        await this.audit.record(tx, {
          organizationId: p.organizationId,
          actorUserId: p.userId,
          actorIp: meta.ip,
          requestId: meta.requestId,
          action: "CUSTOMER_CREATED",
          entityType: "Customer",
          entityId: created.id,
          after: detailFields(loaded) as Prisma.InputJsonObject,
        });
        await this.activity.record(tx, {
          organizationId: p.organizationId,
          customerId: created.id,
          actorId: p.employeeId,
          type: "customer.created",
          payload: { displayName: loaded.displayName, type: loaded.type },
        });
        return loaded;
      });
      return this.toDetail(p, row);
    } catch (e) {
      // A concurrent create took a number after the pre-check: same 409, same restricted audit.
      if (isPhoneUniqueViolation(e)) await this.registry.assertFree(p, phones, probe);
      throw e;
    }
  }

  async update(
    p: Principal,
    id: string,
    b: UpdateCustomerRequest,
    meta: CustomerMeta,
  ): Promise<CustomerDetail> {
    const cur = await this.access.loadScoped(p, "customers.edit", id);
    if (cur.archivedAt !== null) {
      throw new BusinessRuleException([
        { path: "", code: "customer_archived", message: "Restore the customer before editing it" },
      ]);
    }

    const currentPrimary = primaryPhone(cur);
    const currentAlternates = alternatePhones(cur);
    const primary = b.phone ?? currentPrimary;
    const alternates = b.alternatePhones ?? currentAlternates;
    const merged = {
      country: b.country ?? cur.country,
      stateCode: b.stateCode !== undefined ? b.stateCode : cur.stateCode,
      gstin: b.gstin !== undefined ? b.gstin : cur.gstin,
      primary,
      alternates,
    };
    const errors = mergedFieldErrors(merged);
    if (errors.length > 0) throw new InvalidInputException(errors);

    const phonesChanged =
      primary !== currentPrimary || alternates.join("|") !== currentAlternates.join("|");

    // A request that changes nothing writes nothing (no version bump, no audit row), but a stale
    // expectedVersion is still a conflict.
    const fieldChanged = (
      [
        ["type", cur.type],
        ["displayName", cur.displayName],
        ["email", cur.email],
        ["city", cur.city],
        ["stateCode", cur.stateCode],
        ["country", cur.country],
        ["gstin", cur.gstin],
        ["source", cur.source],
        ["tags", cur.tags],
      ] as const
    ).some(([k, stored]) => b[k] !== undefined && JSON.stringify(b[k]) !== JSON.stringify(stored));
    if (!phonesChanged && !fieldChanged) {
      if (b.expectedVersion !== cur.version)
        throw new VersionConflictException(String(cur.version));
      return this.toDetail(p, cur);
    }
    const phones: PhoneCheck[] = [
      { path: "phone", e164: primary },
      ...alternates.map((e164, i) => ({ path: `alternatePhones.${i}`, e164 })),
    ];
    const probe = { source: "update", meta, exceptCustomerId: id } as const;
    if (phonesChanged) {
      // D-066: only numbers new to this customer reveal anything (reordering costs nothing).
      const held = new Set([currentPrimary, ...currentAlternates]);
      this.registry.chargeProbe(
        p,
        phones.map((x) => x.e164).filter((n) => !held.has(n)),
      );
      await this.registry.assertFree(p, phones, probe);
    }

    const data: Prisma.CustomerUncheckedUpdateManyInput = { version: { increment: 1 } };
    if (b.type !== undefined) data.type = b.type;
    if (b.displayName !== undefined) data.displayName = b.displayName;
    if (b.email !== undefined) data.email = b.email;
    if (b.city !== undefined) data.city = b.city;
    if (b.stateCode !== undefined) data.stateCode = b.stateCode;
    if (b.country !== undefined) data.country = b.country;
    if (b.gstin !== undefined) data.gstin = b.gstin;
    if (b.source !== undefined) data.source = b.source;
    if (b.tags !== undefined) data.tags = b.tags;

    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const res = await tx.customer.updateMany({
          where: { id, organizationId: p.organizationId, version: b.expectedVersion },
          data,
        });
        if (res.count === 0) {
          const current = await tx.customer.findFirstOrThrow({
            where: { id, organizationId: p.organizationId },
            select: { version: true },
          });
          throw new VersionConflictException(String(current.version));
        }
        if (phonesChanged) {
          await this.registry.replace(tx, p.organizationId, id, primary, alternates);
        }
        const loaded = await tx.customer.findUniqueOrThrow({
          where: { id },
          include: CUSTOMER_ROW_INCLUDE,
        });
        const diff = changedFields(detailFields(cur), detailFields(loaded));
        await this.audit.record(tx, {
          organizationId: p.organizationId,
          actorUserId: p.userId,
          actorIp: meta.ip,
          requestId: meta.requestId,
          action: "CUSTOMER_UPDATED",
          entityType: "Customer",
          entityId: id,
          before: diff.before,
          after: diff.after,
        });
        const changed = timelineFields(Object.keys(diff.after));
        if (changed.length > 0) {
          await this.activity.record(tx, {
            organizationId: p.organizationId,
            customerId: id,
            actorId: p.employeeId,
            type: "customer.updated",
            payload: { changedFields: changed },
          });
        }
        return loaded;
      });
      return this.toDetail(p, row);
    } catch (e) {
      if (phonesChanged && isPhoneUniqueViolation(e)) {
        await this.registry.assertFree(p, phones, probe);
      }
      throw e;
    }
  }

  async archive(
    p: Principal,
    id: string,
    reason: string,
    meta: CustomerMeta,
  ): Promise<CustomerDetail> {
    await this.access.loadScoped(p, "customers.delete", id);
    return this.setArchived(p, id, true, reason, meta);
  }

  async restore(
    p: Principal,
    id: string,
    reason: string,
    meta: CustomerMeta,
  ): Promise<CustomerDetail> {
    await this.access.loadScoped(p, "customers.delete", id);
    return this.setArchived(p, id, false, reason, meta);
  }

  async transferOwner(
    p: Principal,
    id: string,
    b: { employeeId: string; reason: string; expectedVersion: number },
    meta: CustomerMeta,
  ): Promise<CustomerDetail> {
    const cur = await this.access.loadScoped(p, "customers.assign", id);
    if (b.employeeId === cur.ownerId) {
      throw new InvalidInputException([
        {
          path: "employeeId",
          code: "same_owner",
          message: "The customer already belongs to this employee",
        },
      ]);
    }
    // D-050: a non-owner never transfers a customer to themselves.
    if (!p.isOwner && b.employeeId === p.employeeId) throw new ForbiddenException();
    const newOwner = await this.assignableOwner(p, b.employeeId, "employeeId");

    const row = await this.prisma.$transaction(async (tx) => {
      const res = await tx.customer.updateMany({
        where: { id, organizationId: p.organizationId, version: b.expectedVersion },
        data: {
          ownerId: newOwner.id,
          departmentId: newOwner.primaryDepartmentId,
          version: { increment: 1 },
        },
      });
      if (res.count === 0) {
        const current = await tx.customer.findFirstOrThrow({
          where: { id, organizationId: p.organizationId },
          select: { version: true },
        });
        throw new VersionConflictException(String(current.version));
      }
      const loaded = await tx.customer.findUniqueOrThrow({
        where: { id },
        include: CUSTOMER_ROW_INCLUDE,
      });
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "CUSTOMER_OWNER_CHANGED",
        entityType: "Customer",
        entityId: id,
        before: { ownerId: cur.ownerId, departmentId: cur.departmentId },
        after: { ownerId: newOwner.id, departmentId: newOwner.primaryDepartmentId },
        reason: b.reason,
      });
      await this.activity.record(tx, {
        organizationId: p.organizationId,
        customerId: id,
        actorId: p.employeeId,
        type: "customer.owner_changed",
        payload: { fromEmployeeId: cur.ownerId, toEmployeeId: newOwner.id },
      });
      return loaded;
    });
    return this.toDetail(p, row);
  }

  /** The detail view for one caller: allowedActions follow the caller's scope and the archive state. */
  async toDetail(p: Principal, row: CustomerRow): Promise<CustomerDetail> {
    const [edit, remove, assign] = await Promise.all([
      this.access.canAccess(p, "customers.edit", row),
      this.access.canAccess(p, "customers.delete", row),
      this.access.canAccess(p, "customers.assign", row),
    ]);
    const archived = row.archivedAt !== null;
    const allowedActions: CustomerDetail["allowedActions"] = [];
    if (edit && !archived) allowedActions.push("edit");
    if (remove && !archived) allowedActions.push("archive");
    if (remove && archived) allowedActions.push("restore");
    if (assign) allowedActions.push("transfer_owner");
    return { ...detailFields(row), allowedActions } as CustomerDetail;
  }

  private async setArchived(
    p: Principal,
    id: string,
    archive: boolean,
    reason: string,
    meta: CustomerMeta,
  ): Promise<CustomerDetail> {
    const row = await this.prisma.$transaction(async (tx) => {
      const res = await tx.customer.updateMany({
        where: {
          id,
          organizationId: p.organizationId,
          archivedAt: archive ? null : { not: null },
        },
        data: {
          archivedAt: archive ? new Date() : null,
          version: { increment: 1 },
        },
      });
      if (res.count === 0) {
        throw new BusinessRuleException([
          archive
            ? { path: "", code: "already_archived", message: "The customer is already archived" }
            : { path: "", code: "not_archived", message: "The customer is not archived" },
        ]);
      }
      const loaded = await tx.customer.findUniqueOrThrow({
        where: { id },
        include: CUSTOMER_ROW_INCLUDE,
      });
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: archive ? "CUSTOMER_ARCHIVED" : "CUSTOMER_RESTORED",
        entityType: "Customer",
        entityId: id,
        before: { archived: !archive },
        after: { archived: archive },
        reason,
      });
      await this.activity.record(tx, {
        organizationId: p.organizationId,
        customerId: id,
        actorId: p.employeeId,
        type: archive ? "customer.archived" : "customer.restored",
        payload: {},
      });
      return loaded;
    });
    return this.toDetail(p, row);
  }

  private async selfAsOwner(
    p: Principal,
  ): Promise<{ id: string; primaryDepartmentId: string | null }> {
    const e = await this.prisma.employee.findFirstOrThrow({
      where: { id: p.employeeId, organizationId: p.organizationId },
      select: { id: true, primaryDepartmentId: true },
    });
    return e;
  }

  /**
   * The employee who may own a customer: decided by `eligibleOwnerWhere`, the same filter the owner
   * pickers list from (D-067), so the picker and the write can never disagree. ACTIVE, holding
   * customers.view (or the organisation owner); below customers.assign scope all, in one of the
   * caller's departments (D-050). Anything else answers the same 400 `invalid_owner`; the lookup
   * below only chooses the message.
   */
  private async assignableOwner(
    p: Principal,
    employeeId: string,
    path: "ownerEmployeeId" | "employeeId",
  ): Promise<{ id: string; primaryDepartmentId: string | null }> {
    const eligible = await this.prisma.employee.findFirst({
      where: { AND: [{ id: employeeId }, eligibleOwnerWhere(p)] },
      select: { id: true, primaryDepartmentId: true },
    });
    if (eligible) return eligible;
    const e = await this.prisma.employee.findFirst({
      where: { id: employeeId, organizationId: p.organizationId },
      select: {
        id: true,
        primaryDepartmentId: true,
        user: { select: { status: true, ownedOrganization: { select: { id: true } } } },
        permissions: { where: { module: "customers", action: "view" }, select: { scope: true } },
      },
    });
    const invalid = (message: string): never => {
      throw new InvalidInputException([{ path, code: "invalid_owner", message }]);
    };
    if (!e) return invalid("Unknown or inactive employee");
    const isOwner = e.user.ownedOrganization?.id === p.organizationId;
    if (e.user.status !== "ACTIVE") return invalid("Unknown or inactive employee");
    if (!isOwner && e.permissions.length === 0) {
      return invalid("This employee cannot view customers");
    }
    return invalid("This employee is outside your departments");
  }
}
