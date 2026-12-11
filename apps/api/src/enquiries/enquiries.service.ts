/**
 * Enquiries (CRM-4-BE, D-072). Every record decision goes through EnquiryAccessService; every write
 * runs in one transaction with its audit row and, where the contract has one, its ActivityEvent.
 *
 * - Create needs the customer in the caller's customers.view scope (404 otherwise), refuses an
 *   archived customer (422 customer_archived) and starts at NEW. A different owner needs
 *   enquiries.assign and the owner rules (eligibleEnquiryOwnerWhere).
 * - Mutations lock the enquiry row first (lockEnquiry…), refuse archived enquiries (422
 *   enquiry_archived, restore excepted) and archived customers (422 customer_archived).
 * - Status changes follow ENQUIRY_TRANSITIONS (422 invalid_transition otherwise). LOST stores its
 *   reason; leaving LOST clears it.
 * - Audit rows carry ids and field names only; events carry the strict payloads of
 *   ENQUIRY_ACTIVITY_PAYLOADS.
 */
import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import {
  canTransitionEnquiry,
  ENQUIRY_STAGES,
  ENQUIRY_UPDATABLE_FIELDS,
  EXPORT_MAX_ROWS,
  type ChangeEnquiryStatusRequest,
  type CreateEnquiryRequest,
  type EnquiryDetail,
  type EnquiryExportQuery,
  type EnquiryListQuery,
  type EnquirySummary,
  type UpdateEnquiryRequest,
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
import { CustomerAccessService } from "../customers/customer-access.service";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { lockCustomerActive, scopedCustomer, type CrmMeta } from "../crm/crm-common";
import {
  enquiryExportCsv,
  exportAuditFilters,
  withinExportLimit,
} from "../crm-management/crm-exports";
import { istDayStart } from "../tasks/task-due";
import {
  EnquiryAccessService,
  ENQUIRY_ROW_INCLUDE,
  type EnquiryRow,
} from "./enquiry-access.service";
import { eligibleEnquiryOwnerWhere } from "./enquiry-owner-eligibility";
import { enquiryBusinessRule, lockEnquiry, lockEnquiryActive } from "./enquiry-lock";
import {
  allowedActionsOf,
  daysBetween,
  dateOf,
  detailOf,
  ENQUIRY_LIST_INCLUDE,
  summaryOf,
  wireValues,
  type EnquiryListRow,
} from "./enquiry-views";

/** The stored fields a PATCH can change, after the request is applied. */
type MergedValues = Pick<
  EnquiryRow,
  | "destinations"
  | "tripType"
  | "startingCity"
  | "travelStart"
  | "travelEnd"
  | "flexibleDates"
  | "adults"
  | "childAges"
  | "infants"
  | "requirements"
  | "budgetPaise"
  | "source"
  | "priority"
  | "remarks"
>;

export interface EnquiryListPage {
  items: EnquirySummary[];
  page: number;
  pageSize: number;
  total: number;
}

function sortOrder(sort: EnquiryListQuery["sort"]): Prisma.EnquiryOrderByWithRelationInput[] {
  const desc = sort.startsWith("-");
  const field = desc ? sort.slice(1) : sort;
  const dir = desc ? "desc" : "asc";
  if (field === "travelStart") {
    // Enquiries without travel dates sort last in both directions.
    return [{ travelStart: { sort: dir, nulls: "last" } }, { id: "asc" }];
  }
  const key = field === "createdAt" ? "createdAt" : "updatedAt";
  return [{ [key]: dir }, { id: "asc" }] as Prisma.EnquiryOrderByWithRelationInput[];
}

@Injectable()
export class EnquiriesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(EnquiryAccessService) private readonly access: EnquiryAccessService,
    @Inject(CustomerAccessService) private readonly customers: CustomerAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ActivityWriter) private readonly activity: ActivityWriter,
  ) {}

  async list(p: Principal, q: EnquiryListQuery): Promise<EnquiryListPage> {
    const filters: Prisma.EnquiryWhereInput[] = [
      await this.access.listWhere(p, "enquiries.view"),
      ...(await this.filtersOf(p.organizationId, q)),
    ];
    const where: Prisma.EnquiryWhereInput = { AND: filters };

    const [total, rows] = await Promise.all([
      this.prisma.enquiry.count({ where }),
      this.prisma.enquiry.findMany({
        where,
        include: ENQUIRY_LIST_INCLUDE,
        orderBy: sortOrder(q.sort),
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map((r: EnquiryListRow) => summaryOf(r)),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  /**
   * GET /enquiries/export (CRM-6, D-083): the list filters within the caller's view scope, createdAt then
   * id, at most EXPORT_MAX_ROWS rows (422 export_too_large otherwise, nothing written). Audited with the
   * row count and the filters only.
   */
  async exportCsv(
    p: Principal,
    q: EnquiryExportQuery,
    meta: CrmMeta,
  ): Promise<{ csv: string; rowCount: number }> {
    // Both scopes bound an export: what the caller may list AND what the export key reaches (D-083).
    const where: Prisma.EnquiryWhereInput = {
      AND: [
        await this.access.listWhere(p, "enquiries.view"),
        await this.access.listWhere(p, "enquiries.export"),
        ...(await this.filtersOf(p.organizationId, q)),
      ],
    };
    const rows = withinExportLimit(
      await this.prisma.enquiry.findMany({
        where,
        include: ENQUIRY_ROW_INCLUDE,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: EXPORT_MAX_ROWS + 1,
      }),
    );
    const csv = enquiryExportCsv(rows);
    await this.prisma.$transaction((tx) =>
      this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "ENQUIRIES_EXPORTED",
        entityType: "Enquiry",
        after: { rowCount: rows.length, filters: exportAuditFilters(q) },
      }),
    );
    return { csv, rowCount: rows.length };
  }

  /**
   * The list filters of GET /enquiries and its export (the record scope is added by the caller).
   * `stage` keeps the statuses of its stage (ANDed with `status`); `createdFrom` keeps enquiries created
   * from that Asia/Kolkata date on.
   */
  private async filtersOf(
    organizationId: string,
    q: EnquiryExportQuery,
  ): Promise<Prisma.EnquiryWhereInput[]> {
    const filters: Prisma.EnquiryWhereInput[] = [];
    if (q.customerId) filters.push({ customerId: q.customerId });
    if (q.status) filters.push({ status: q.status });
    if (q.stage) filters.push({ status: { in: [...ENQUIRY_STAGES[q.stage]] } });
    if (q.createdFrom) filters.push({ createdAt: { gte: istDayStart(q.createdFrom) } });
    if (q.priority) filters.push({ priority: q.priority });
    if (q.ownerEmployeeId) filters.push({ ownerId: q.ownerEmployeeId });
    if (!q.includeArchived) filters.push({ archivedAt: null });
    if (q.q) filters.push(await this.searchWhere(organizationId, q.q));
    return filters;
  }

  /**
   * `q`: the customer's name, phone digits (from three digits) or a destination. Destinations are
   * matched case-insensitively inside the array; the caller's scope is applied by the outer query.
   */
  private async searchWhere(organizationId: string, q: string): Promise<Prisma.EnquiryWhereInput> {
    const or: Prisma.EnquiryWhereInput[] = [
      { customer: { displayName: { contains: q, mode: "insensitive" } } },
    ];
    const digits = q.replace(/\D/g, "");
    if (digits.length >= 3) {
      or.push({ customer: { phones: { some: { phoneE164: { contains: digits } } } } });
    }
    const hits = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Enquiry"
       WHERE "organizationId" = ${organizationId}::uuid
         AND EXISTS (SELECT 1 FROM unnest("destinations") AS d WHERE strpos(lower(d), lower(${q})) > 0)`;
    if (hits.length > 0) or.push({ id: { in: hits.map((h) => h.id) } });
    return { OR: or };
  }

  async get(p: Principal, id: string): Promise<EnquiryDetail> {
    return this.toDetail(p, await this.access.loadScoped(p, "enquiries.view", id));
  }

  async create(p: Principal, b: CreateEnquiryRequest, meta: CrmMeta): Promise<EnquiryDetail> {
    const ownerId = b.ownerEmployeeId ?? p.employeeId;
    if (ownerId !== p.employeeId && !can(p, "enquiries.assign")) {
      throw new PermissionDeniedException("enquiries.assign");
    }
    // The customer must be visible under customers.view; otherwise the standard 404.
    await scopedCustomer(this.customers, p, b.customerId);
    const owner =
      ownerId === p.employeeId
        ? await this.selfAsOwner(p)
        : await this.assignableOwner(p, ownerId, "ownerEmployeeId");

    const travelStart = b.travelStart ? dateOf(b.travelStart) : null;
    const travelEnd = b.travelEnd ? dateOf(b.travelEnd) : null;
    // Nights: the request's value (already checked against the dates by the contract), else the days.
    const nights =
      b.nights ?? (travelStart && travelEnd ? daysBetween(travelStart, travelEnd) : null);

    const row = await this.prisma.$transaction(async (tx) => {
      await lockCustomerActive(tx, p.organizationId, b.customerId);
      const created = await tx.enquiry.create({
        data: {
          organizationId: p.organizationId,
          customerId: b.customerId,
          status: "NEW",
          priority: b.priority,
          destinations: b.destinations,
          tripType: b.tripType,
          startingCity: b.startingCity ?? null,
          travelStart,
          travelEnd,
          flexibleDates: b.flexibleDates,
          nights,
          adults: b.adults,
          childAges: b.childAges,
          infants: b.infants,
          requirements: b.requirements ?? null,
          budgetPaise: b.budgetPaise === undefined ? null : BigInt(b.budgetPaise),
          source: b.source ?? null,
          remarks: b.remarks ?? null,
          ownerId: owner.id,
          createdById: p.employeeId,
          departmentId: owner.primaryDepartmentId,
        },
        select: { id: true },
      });
      const loaded = await this.loadInTx(tx, p.organizationId, created.id);
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "ENQUIRY_CREATED",
        entityType: "Enquiry",
        entityId: created.id,
        after: {
          customerId: b.customerId,
          ownerId: owner.id,
          departmentId: owner.primaryDepartmentId,
        } as Prisma.InputJsonObject,
      });
      await this.activity.record(tx, {
        organizationId: p.organizationId,
        customerId: b.customerId,
        enquiryId: created.id,
        actorId: p.employeeId,
        type: "enquiry.created",
        payload: { enquiryId: created.id, status: "NEW" },
      });
      return loaded;
    });
    return this.toDetail(p, row);
  }

  async update(
    p: Principal,
    id: string,
    b: UpdateEnquiryRequest,
    meta: CrmMeta,
  ): Promise<EnquiryDetail> {
    await this.access.loadScoped(p, "enquiries.edit", id);
    const row = await this.prisma.$transaction(async (tx) => {
      const lock = await lockEnquiryActive(tx, p.organizationId, id);
      const cur = await this.loadInTx(tx, p.organizationId, lock.id);
      const merged = this.merge(cur, b);
      const next = { ...merged.values, nights: merged.nights };
      const before = wireValues(cur);
      const after = wireValues({ ...cur, ...next });
      const changed = ENQUIRY_UPDATABLE_FIELDS.filter(
        (f) => JSON.stringify(before[f]) !== JSON.stringify(after[f]),
      );

      // A request that changes nothing writes nothing; a stale expectedVersion is still a conflict.
      if (b.expectedVersion !== cur.version)
        throw new VersionConflictException(String(cur.version));
      if (changed.length === 0) return cur;

      const patch: Record<string, unknown> = {};
      for (const f of changed) patch[f] = next[f];
      const res = await tx.enquiry.updateMany({
        where: { id, organizationId: p.organizationId, version: b.expectedVersion },
        data: { ...patch, version: { increment: 1 } } as Prisma.EnquiryUncheckedUpdateManyInput,
      });
      if (res.count === 0) {
        const now = await tx.enquiry.findFirstOrThrow({
          where: { id, organizationId: p.organizationId },
          select: { version: true },
        });
        throw new VersionConflictException(String(now.version));
      }
      const loaded = await this.loadInTx(tx, p.organizationId, id);
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "ENQUIRY_UPDATED",
        entityType: "Enquiry",
        entityId: id,
        after: { changedFields: changed } as Prisma.InputJsonObject,
      });
      await this.activity.record(tx, {
        organizationId: p.organizationId,
        customerId: cur.customerId,
        enquiryId: id,
        actorId: p.employeeId,
        type: "enquiry.updated",
        payload: { enquiryId: id, changedFields: [...changed] },
      });
      return loaded;
    });
    return this.toDetail(p, row);
  }

  async changeStatus(
    p: Principal,
    id: string,
    b: ChangeEnquiryStatusRequest,
    meta: CrmMeta,
  ): Promise<EnquiryDetail> {
    await this.access.loadScoped(p, "enquiries.edit", id);
    const row = await this.prisma.$transaction(async (tx) => {
      const lock = await lockEnquiryActive(tx, p.organizationId, id);
      const cur = await this.loadInTx(tx, p.organizationId, lock.id);
      if (cur.version !== b.expectedVersion)
        throw new VersionConflictException(String(cur.version));
      if (!canTransitionEnquiry(cur.status, b.to)) {
        throw enquiryBusinessRule(
          "invalid_transition",
          `An enquiry cannot move from ${cur.status} to ${b.to}`,
        );
      }
      const lostReason = b.to === "LOST" ? (b.lostReason ?? null) : null;
      const res = await tx.enquiry.updateMany({
        where: { id, organizationId: p.organizationId, version: b.expectedVersion },
        data: { status: b.to, lostReason, version: { increment: 1 } },
      });
      if (res.count === 0) throw new VersionConflictException(String(cur.version));
      const loaded = await this.loadInTx(tx, p.organizationId, id);
      const changedFields = cur.lostReason === lostReason ? ["status"] : ["status", "lostReason"];
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "ENQUIRY_STATUS_CHANGED",
        entityType: "Enquiry",
        entityId: id,
        after: { changedFields } as Prisma.InputJsonObject,
      });
      await this.activity.record(tx, {
        organizationId: p.organizationId,
        customerId: cur.customerId,
        enquiryId: id,
        actorId: p.employeeId,
        type: "enquiry.status_changed",
        payload: { enquiryId: id, from: cur.status, to: b.to, lostReason },
      });
      return loaded;
    });
    return this.toDetail(p, row);
  }

  /**
   * Archive and restore write the audit row only: the timeline registry has no enquiry archive event
   * yet (see the CRM-4-BE report: a contract addition is needed first).
   */
  async archive(p: Principal, id: string, reason: string, meta: CrmMeta): Promise<EnquiryDetail> {
    await this.access.loadScoped(p, "enquiries.delete", id);
    return this.setArchived(p, id, true, reason, meta);
  }

  async restore(p: Principal, id: string, reason: string, meta: CrmMeta): Promise<EnquiryDetail> {
    await this.access.loadScoped(p, "enquiries.delete", id);
    return this.setArchived(p, id, false, reason, meta);
  }

  async transferOwner(
    p: Principal,
    id: string,
    b: { employeeId: string; reason: string; expectedVersion: number },
    meta: CrmMeta,
  ): Promise<EnquiryDetail> {
    const cur = await this.access.loadScoped(p, "enquiries.assign", id);
    if (b.employeeId === cur.ownerId) {
      throw new InvalidInputException([
        {
          path: "employeeId",
          code: "same_owner",
          message: "The enquiry already belongs to this employee",
        },
      ]);
    }
    // D-050: a non-owner never transfers an enquiry to themselves.
    if (!p.isOwner && b.employeeId === p.employeeId) throw new ForbiddenException();
    const newOwner = await this.assignableOwner(p, b.employeeId, "employeeId");

    const row = await this.prisma.$transaction(async (tx) => {
      const lock = await lockEnquiryActive(tx, p.organizationId, id);
      const before = await this.loadInTx(tx, p.organizationId, lock.id);
      const res = await tx.enquiry.updateMany({
        where: { id, organizationId: p.organizationId, version: b.expectedVersion },
        data: {
          ownerId: newOwner.id,
          departmentId: newOwner.primaryDepartmentId,
          version: { increment: 1 },
        },
      });
      if (res.count === 0) throw new VersionConflictException(String(before.version));
      const loaded = await this.loadInTx(tx, p.organizationId, id);
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: "ENQUIRY_OWNER_CHANGED",
        entityType: "Enquiry",
        entityId: id,
        before: { ownerId: before.ownerId, departmentId: before.departmentId },
        after: { ownerId: newOwner.id, departmentId: newOwner.primaryDepartmentId },
        reason: b.reason,
      });
      await this.activity.record(tx, {
        organizationId: p.organizationId,
        customerId: before.customerId,
        enquiryId: id,
        actorId: p.employeeId,
        type: "enquiry.owner_changed",
        payload: { enquiryId: id, fromEmployeeId: before.ownerId, toEmployeeId: newOwner.id },
      });
      return loaded;
    });
    return this.toDetail(p, row);
  }

  /** The detail view for one caller: allowedActions follow the caller's scope and both archive states. */
  async toDetail(p: Principal, row: EnquiryRow): Promise<EnquiryDetail> {
    const [edit, remove, assign] = await Promise.all([
      this.access.canAccess(p, "enquiries.edit", row),
      this.access.canAccess(p, "enquiries.delete", row),
      this.access.canAccess(p, "enquiries.assign", row),
    ]);
    return detailOf(row, allowedActionsOf(row, { edit, remove, assign }));
  }

  private async setArchived(
    p: Principal,
    id: string,
    archive: boolean,
    reason: string,
    meta: CrmMeta,
  ): Promise<EnquiryDetail> {
    const row = await this.prisma.$transaction(async (tx) => {
      const lock = await lockEnquiry(tx, p.organizationId, id);
      if (archive && lock.archivedAt !== null) {
        throw enquiryBusinessRule("already_archived", "The enquiry is already archived");
      }
      if (!archive && lock.archivedAt === null) {
        throw enquiryBusinessRule("not_archived", "The enquiry is not archived");
      }
      await lockCustomerActive(tx, p.organizationId, lock.customerId);
      const res = await tx.enquiry.updateMany({
        where: {
          id,
          organizationId: p.organizationId,
          archivedAt: archive ? null : { not: null },
        },
        data: { archivedAt: archive ? new Date() : null, version: { increment: 1 } },
      });
      if (res.count === 0)
        throw new BusinessRuleException([
          { path: "", code: "invalid_transition", message: "The enquiry changed concurrently" },
        ]);
      const loaded = await this.loadInTx(tx, p.organizationId, id);
      await this.audit.record(tx, {
        organizationId: p.organizationId,
        actorUserId: p.userId,
        actorIp: meta.ip,
        requestId: meta.requestId,
        action: archive ? "ENQUIRY_ARCHIVED" : "ENQUIRY_RESTORED",
        entityType: "Enquiry",
        entityId: id,
        before: { archived: !archive },
        after: { archived: archive },
        reason,
      });
      return loaded;
    });
    return this.toDetail(p, row);
  }

  /** The row of one enquiry, read inside the caller's transaction (after its lock). */
  private async loadInTx(tx: Tx, organizationId: string, id: string): Promise<EnquiryRow> {
    return tx.enquiry.findUniqueOrThrow({
      where: { id, organizationId },
      include: ENQUIRY_ROW_INCLUDE,
    });
  }

  /**
   * The PATCH values after applying the request. Dates re-checked against the stored values; nights
   * follow the dates when the request changes them without naming nights.
   */
  private merge(
    cur: EnquiryRow,
    b: UpdateEnquiryRequest,
  ): { values: MergedValues; nights: number | null } {
    const travelStart =
      b.travelStart !== undefined
        ? b.travelStart
          ? dateOf(b.travelStart)
          : null
        : cur.travelStart;
    const travelEnd =
      b.travelEnd !== undefined ? (b.travelEnd ? dateOf(b.travelEnd) : null) : cur.travelEnd;
    const datesChanged =
      (travelStart?.getTime() ?? null) !== (cur.travelStart?.getTime() ?? null) ||
      (travelEnd?.getTime() ?? null) !== (cur.travelEnd?.getTime() ?? null);
    let nights = b.nights !== undefined ? b.nights : cur.nights;
    if (b.nights === undefined && datesChanged && travelStart && travelEnd) {
      nights = daysBetween(travelStart, travelEnd);
    }
    if (travelStart && travelEnd) {
      const days = daysBetween(travelStart, travelEnd);
      if (days < 0) {
        throw new InvalidInputException([
          { path: "travelEnd", code: "invalid", message: "Ends before it starts" },
        ]);
      }
      if (nights !== null && nights !== days) {
        throw new InvalidInputException([
          { path: "nights", code: "invalid", message: "Does not match the dates" },
        ]);
      }
    }
    return {
      nights,
      values: {
        destinations: b.destinations ?? cur.destinations,
        tripType: b.tripType ?? cur.tripType,
        startingCity: b.startingCity !== undefined ? b.startingCity : cur.startingCity,
        travelStart,
        travelEnd,
        flexibleDates: b.flexibleDates ?? cur.flexibleDates,
        adults: b.adults ?? cur.adults,
        childAges: b.childAges ?? cur.childAges,
        infants: b.infants ?? cur.infants,
        requirements: b.requirements !== undefined ? b.requirements : cur.requirements,
        budgetPaise:
          b.budgetPaise !== undefined
            ? b.budgetPaise === null
              ? null
              : BigInt(b.budgetPaise)
            : cur.budgetPaise,
        source: b.source !== undefined ? b.source : cur.source,
        priority: b.priority ?? cur.priority,
        remarks: b.remarks !== undefined ? b.remarks : cur.remarks,
      },
    };
  }

  /** The owner of a new enquiry: the caller (self, no picker rules). */
  private async selfAsOwner(
    p: Principal,
  ): Promise<{ id: string; primaryDepartmentId: string | null }> {
    return this.prisma.employee.findFirstOrThrow({
      where: { id: p.employeeId, organizationId: p.organizationId },
      select: { id: true, primaryDepartmentId: true },
    });
  }

  /**
   * An employee who may own an enquiry, decided by eligibleEnquiryOwnerWhere (the same filter the
   * pickers list from). Anything else answers 400 `invalid_owner`.
   */
  private async assignableOwner(
    p: Principal,
    employeeId: string,
    path: "ownerEmployeeId" | "employeeId",
  ): Promise<{ id: string; primaryDepartmentId: string | null }> {
    const eligible = await this.prisma.employee.findFirst({
      where: { AND: [{ id: employeeId }, eligibleEnquiryOwnerWhere(p)] },
      select: { id: true, primaryDepartmentId: true },
    });
    if (eligible) return eligible;
    const e = await this.prisma.employee.findFirst({
      where: { id: employeeId, organizationId: p.organizationId },
      select: {
        id: true,
        user: { select: { status: true, ownedOrganization: { select: { id: true } } } },
        permissions: { where: { module: "enquiries", action: "view" }, select: { scope: true } },
      },
    });
    const invalid = (message: string): never => {
      throw new InvalidInputException([{ path, code: "invalid_owner", message }]);
    };
    if (!e) return invalid("Unknown or inactive employee");
    const isOwner = e.user.ownedOrganization?.id === p.organizationId;
    if (e.user.status !== "ACTIVE") return invalid("Unknown or inactive employee");
    if (!isOwner && e.permissions.length === 0) {
      return invalid("This employee cannot view enquiries");
    }
    return invalid("This employee is outside your departments");
  }
}
