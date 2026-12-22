/**
 * Itinerary builder (ENG-2-BE, D-075). Every decision goes through ItineraryAccessService (record
 * scope) and EnquiryAccessService (the parent enquiry must be visible). Every mutation: scoped load →
 * one transaction (enquiry and customer lock, itinerary row lock FOR UPDATE, version check, archive
 * and enquiry guards, catalogue check, write, AuditLog row) → view. The audit row commits or rolls
 * back with the change. Audit rows carry ids, the option number, changed field names and day/item
 * counts only: never titles, descriptions, summaries or notes.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type {
  createItineraryRequestSchema,
  duplicateItineraryRequestSchema,
  ItineraryDetail,
  itineraryListQuerySchema,
  ItinerarySummary,
  replaceItineraryDaysRequestSchema,
} from "@ghar/contracts";
import type { z } from "zod";
import { can, type Principal } from "../access/access-core";
import { VersionConflictException } from "../access/exceptions";
import { AuditService } from "../audit/audit.service";
import type { CrmMeta } from "../crm/crm-common";
import { PrismaService, type Tx } from "../db/prisma.service";
import { EnquiryAccessService } from "../enquiries/enquiry-access.service";
import type { Prisma } from "../generated/prisma/client";
import {
  assertPlanSelectable,
  storedPlan,
  templateRule,
} from "../itinerary-templates/itinerary-template-plan";
import { ItineraryAccessService } from "./itinerary-access.service";
import {
  allocateOptionNo,
  assertEnquiryOpen,
  enquiryClosed,
  itineraryBusinessRule,
  lockEnquiryState,
  lockItinerary,
  shareItinerary,
} from "./itinerary-lock";
import {
  checkHeaderDates,
  dbDate,
  HEADER_FIELDS,
  headerWire,
  prismaHeader,
  requestedHeader,
  type HeaderWire,
  type UpdateItineraryRequest,
} from "./itinerary-header";
import {
  assertCatalogAvailable,
  availabilityOf,
  planCounts,
  planFromInput,
  planFromRows,
  samePlan,
  type PlanDayValues,
} from "./itinerary-plan";
import {
  allowedActionsOf,
  detailOf,
  ITINERARY_DETAIL_INCLUDE,
  ITINERARY_SUMMARY_SELECT,
  referencedIds,
  summaryOf,
  type ItineraryDetailRow,
} from "./itinerary-views";

type CreateItineraryRequest = z.output<typeof createItineraryRequestSchema>;
type ReplaceItineraryDaysRequest = z.output<typeof replaceItineraryDaysRequestSchema>;
type DuplicateItineraryRequest = z.output<typeof duplicateItineraryRequestSchema>;
type ItineraryListQuery = z.output<typeof itineraryListQuerySchema>;

const COPY_SUFFIX = " (copy)";
const TITLE_MAX = 200;

@Injectable()
export class ItinerariesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ItineraryAccessService) private readonly access: ItineraryAccessService,
    @Inject(EnquiryAccessService) private readonly enquiries: EnquiryAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** All options of one enquiry the caller may see (itineraries.view record scope), by option number. */
  async list(p: Principal, q: ItineraryListQuery): Promise<{ items: ItinerarySummary[] }> {
    if (!(await this.enquiries.inScope(p, "enquiries.view", q.enquiryId))) {
      throw new NotFoundException();
    }
    const filters: Prisma.ItineraryWhereInput[] = [
      await this.access.listWhere(p, "itineraries.view"),
      { enquiryId: q.enquiryId },
    ];
    if (!q.includeArchived) filters.push({ archivedAt: null });
    const rows = await this.prisma.itinerary.findMany({
      where: { AND: filters },
      select: ITINERARY_SUMMARY_SELECT,
      orderBy: [{ optionNo: "asc" }],
    });
    return { items: rows.map((r) => summaryOf(r)) };
  }

  async get(p: Principal, id: string): Promise<ItineraryDetail> {
    return this.toDetail(p, await this.access.loadScoped(p, "itineraries.view", id));
  }

  /**
   * A new option of an enquiry, owned by the caller. With `templateId` (ENG-3, D-089) it starts from an
   * active template of the organisation: its days are copied (fresh rows), and its summary, inclusions
   * and exclusions where the request does not give them (`given`: the body's own keys, since an empty
   * list is a default and not a choice). Otherwise the day plan is empty.
   */
  async create(
    p: Principal,
    b: CreateItineraryRequest,
    meta: CrmMeta,
    given: ReadonlySet<string>,
  ): Promise<ItineraryDetail> {
    if (!(await this.enquiries.inScope(p, "enquiries.view", b.enquiryId))) {
      throw new NotFoundException();
    }
    checkHeaderDates({
      travelStart: b.travelStart ?? null,
      travelEnd: b.travelEnd ?? null,
      nights: b.nights,
    });
    const creator = await this.prisma.employee.findFirstOrThrow({
      where: { id: p.employeeId, organizationId: p.organizationId },
      select: { primaryDepartmentId: true },
    });

    const row = await this.prisma.$transaction(async (tx) => {
      const enq = await lockEnquiryState(tx, p.organizationId, b.enquiryId, true);
      assertEnquiryOpen(enq);
      let tpl: { summary: string | null; inclusions: string[]; exclusions: string[] } | null = null;
      let plan: PlanDayValues[] | null = null;
      if (b.templateId !== undefined) {
        const found = await tx.itineraryTemplate.findFirst({
          where: { id: b.templateId, organizationId: p.organizationId, archivedAt: null },
          select: { summary: true, inclusions: true, exclusions: true, days: true },
        });
        if (!found) throw templateRule("template_not_available", "The template is not available");
        tpl = found;
        plan = storedPlan(found.days);
        await assertPlanSelectable(
          tx,
          p.organizationId,
          plan,
          "The template uses a hotel or vehicle that is no longer available",
        );
      }
      const optionNo = await allocateOptionNo(tx, p.organizationId, b.enquiryId);
      const created = await tx.itinerary.create({
        data: {
          organizationId: p.organizationId,
          enquiryId: b.enquiryId,
          optionNo,
          title: b.title,
          destinations: b.destinations,
          travelStart: dbDate(b.travelStart ?? null),
          travelEnd: dbDate(b.travelEnd ?? null),
          nights: b.nights,
          adults: b.adults,
          childAges: b.childAges,
          infants: b.infants,
          summary: b.summary ?? tpl?.summary ?? null,
          inclusions: tpl && !given.has("inclusions") ? tpl.inclusions : b.inclusions,
          exclusions: tpl && !given.has("exclusions") ? tpl.exclusions : b.exclusions,
          ownerId: p.employeeId,
          createdById: p.employeeId,
          departmentId: creator.primaryDepartmentId,
        },
        select: { id: true },
      });
      if (plan !== null) await this.writeDays(tx, p.organizationId, created.id, plan);
      await this.audit.record(tx, {
        ...this.auditBase(p, meta),
        action: "ITINERARY_CREATED",
        entityType: "Itinerary",
        entityId: created.id,
        after: {
          enquiryId: b.enquiryId,
          optionNo,
          ownerId: p.employeeId,
          departmentId: creator.primaryDepartmentId,
          ...(b.templateId !== undefined ? { templateId: b.templateId } : {}),
        } as Prisma.InputJsonObject,
      });
      return this.loadInTx(tx, p.organizationId, created.id);
    });
    return this.toDetail(p, row);
  }

  /** Header fields of one option. Writes nothing when nothing changes. */
  async update(
    p: Principal,
    id: string,
    b: UpdateItineraryRequest,
    meta: CrmMeta,
  ): Promise<ItineraryDetail> {
    const cur = await this.access.loadScoped(p, "itineraries.edit", id);
    const row = await this.prisma.$transaction(async (tx) => {
      const enq = await lockEnquiryState(tx, p.organizationId, cur.enquiryId, false);
      const lock = await lockItinerary(tx, p.organizationId, id);
      if (b.expectedVersion !== lock.version) {
        throw new VersionConflictException(String(lock.version));
      }
      if (lock.archivedAt !== null) {
        throw itineraryBusinessRule("record_archived", "Restore the itinerary before changing it");
      }
      assertEnquiryOpen(enq);

      const stored = await this.loadInTx(tx, p.organizationId, id);
      const wire = headerWire(stored);
      const next: HeaderWire = { ...wire, ...requestedHeader(b) };
      checkHeaderDates(next);
      const changed = HEADER_FIELDS.filter(
        (f) => JSON.stringify(wire[f]) !== JSON.stringify(next[f]),
      );
      if (changed.length === 0) return stored;

      const res = await tx.itinerary.updateMany({
        where: { id, organizationId: p.organizationId, version: b.expectedVersion },
        data: { ...prismaHeader(next, changed), version: { increment: 1 } },
      });
      if (res.count === 0) throw new VersionConflictException(String(lock.version));
      await this.audit.record(tx, {
        ...this.auditBase(p, meta),
        action: "ITINERARY_UPDATED",
        entityType: "Itinerary",
        entityId: id,
        after: { changedFields: [...changed] } as Prisma.InputJsonObject,
      });
      return this.loadInTx(tx, p.organizationId, id);
    });
    return this.toDetail(p, row);
  }

  /**
   * Replaces the whole day plan of this option (and only this option). Hotels and vehicles that are
   * new in the plan must be selectable; kept ones may stay. Writes nothing when the plan is unchanged.
   */
  async replaceDays(
    p: Principal,
    id: string,
    b: ReplaceItineraryDaysRequest,
    meta: CrmMeta,
  ): Promise<ItineraryDetail> {
    const cur = await this.access.loadScoped(p, "itineraries.edit", id);
    const plan = planFromInput(b.days);
    const row = await this.prisma.$transaction(async (tx) => {
      const enq = await lockEnquiryState(tx, p.organizationId, cur.enquiryId, false);
      const lock = await lockItinerary(tx, p.organizationId, id);
      if (b.expectedVersion !== lock.version) {
        throw new VersionConflictException(String(lock.version));
      }
      if (lock.archivedAt !== null) {
        throw itineraryBusinessRule("record_archived", "Restore the itinerary before changing it");
      }
      assertEnquiryOpen(enq);

      const stored = await this.loadInTx(tx, p.organizationId, id);
      await assertCatalogAvailable(tx, p.organizationId, plan, referencedIds(stored));
      if (samePlan(planFromRows(stored.days), plan)) return stored;

      await this.writeDays(tx, p.organizationId, id, plan);
      const res = await tx.itinerary.updateMany({
        where: { id, organizationId: p.organizationId, version: b.expectedVersion },
        data: { version: { increment: 1 } },
      });
      if (res.count === 0) throw new VersionConflictException(String(lock.version));
      await this.audit.record(tx, {
        ...this.auditBase(p, meta),
        action: "ITINERARY_DAYS_UPDATED",
        entityType: "Itinerary",
        entityId: id,
        after: { ...planCounts(plan), changedFields: ["days"] } as Prisma.InputJsonObject,
      });
      return this.loadInTx(tx, p.organizationId, id);
    });
    return this.toDetail(p, row);
  }

  /**
   * A new option of the same enquiry, copied from a visible, active option: header, days and items.
   * Refused (422) when the source uses a hotel or vehicle that is not selectable any more.
   */
  async duplicate(
    p: Principal,
    id: string,
    b: DuplicateItineraryRequest,
    meta: CrmMeta,
  ): Promise<ItineraryDetail> {
    const src = await this.access.loadScoped(p, "itineraries.view", id);
    const creator = await this.prisma.employee.findFirstOrThrow({
      where: { id: p.employeeId, organizationId: p.organizationId },
      select: { primaryDepartmentId: true },
    });

    const row = await this.prisma.$transaction(async (tx) => {
      const enq = await lockEnquiryState(tx, p.organizationId, src.enquiryId, true);
      assertEnquiryOpen(enq);
      const lock = await shareItinerary(tx, p.organizationId, id);
      if (lock.archivedAt !== null) {
        throw itineraryBusinessRule(
          "record_archived",
          "Restore the itinerary before duplicating it",
        );
      }
      const source = await this.loadInTx(tx, p.organizationId, id);
      const refs = referencedIds(source);
      const avail = await availabilityOf(tx, p.organizationId, refs.hotelIds, refs.vehicleIds);
      const unavailable =
        refs.hotelIds.some((h) => !avail.hotelIds.has(h)) ||
        refs.vehicleIds.some((v) => !avail.vehicleIds.has(v));
      if (unavailable) {
        throw itineraryBusinessRule(
          "contains_unavailable_items",
          "The itinerary uses a hotel or vehicle that is no longer available",
        );
      }

      const optionNo = await allocateOptionNo(tx, p.organizationId, src.enquiryId);
      const sourceWire = headerWire(source);
      const copy = await tx.itinerary.create({
        data: {
          organizationId: p.organizationId,
          enquiryId: src.enquiryId,
          optionNo,
          title: b.title ?? copyTitle(sourceWire.title),
          destinations: sourceWire.destinations,
          travelStart: dbDate(sourceWire.travelStart),
          travelEnd: dbDate(sourceWire.travelEnd),
          nights: sourceWire.nights,
          adults: sourceWire.adults,
          childAges: sourceWire.childAges,
          infants: sourceWire.infants,
          summary: sourceWire.summary,
          inclusions: sourceWire.inclusions,
          exclusions: sourceWire.exclusions,
          ownerId: p.employeeId,
          createdById: p.employeeId,
          departmentId: creator.primaryDepartmentId,
        },
        select: { id: true },
      });
      const plan = planFromRows(source.days);
      await this.writeDays(tx, p.organizationId, copy.id, plan);
      await this.audit.record(tx, {
        ...this.auditBase(p, meta),
        action: "ITINERARY_CREATED",
        entityType: "Itinerary",
        entityId: copy.id,
        after: {
          enquiryId: src.enquiryId,
          optionNo,
          sourceItineraryId: id,
          ownerId: p.employeeId,
          departmentId: creator.primaryDepartmentId,
          ...planCounts(plan),
        } as Prisma.InputJsonObject,
      });
      return this.loadInTx(tx, p.organizationId, copy.id);
    });
    return this.toDetail(p, row);
  }

  async archive(
    p: Principal,
    id: string,
    expectedVersion: number,
    reason: string,
    meta: CrmMeta,
  ): Promise<ItineraryDetail> {
    const cur = await this.access.loadScoped(p, "itineraries.delete", id);
    return this.setArchived(p, cur, true, expectedVersion, reason, meta);
  }

  async restore(
    p: Principal,
    id: string,
    expectedVersion: number,
    reason: string,
    meta: CrmMeta,
  ): Promise<ItineraryDetail> {
    const cur = await this.access.loadScoped(p, "itineraries.delete", id);
    return this.setArchived(p, cur, false, expectedVersion, reason, meta);
  }

  private async setArchived(
    p: Principal,
    cur: ItineraryDetailRow,
    archive: boolean,
    expectedVersion: number,
    reason: string,
    meta: CrmMeta,
  ): Promise<ItineraryDetail> {
    const row = await this.prisma.$transaction(async (tx) => {
      const enq = await lockEnquiryState(tx, p.organizationId, cur.enquiryId, false);
      const lock = await lockItinerary(tx, p.organizationId, cur.id);
      if (expectedVersion !== lock.version) {
        throw new VersionConflictException(String(lock.version));
      }
      if (archive && lock.archivedAt !== null) {
        throw itineraryBusinessRule("already_archived", "The itinerary is already archived");
      }
      if (!archive && lock.archivedAt === null) {
        throw itineraryBusinessRule("not_archived", "The itinerary is not archived");
      }
      if (!archive) assertEnquiryOpen(enq);

      const res = await tx.itinerary.updateMany({
        where: {
          id: cur.id,
          organizationId: p.organizationId,
          version: expectedVersion,
          archivedAt: archive ? null : { not: null },
        },
        data: { archivedAt: archive ? new Date() : null, version: { increment: 1 } },
      });
      if (res.count === 0) throw new VersionConflictException(String(lock.version));
      await this.audit.record(tx, {
        ...this.auditBase(p, meta),
        action: archive ? "ITINERARY_ARCHIVED" : "ITINERARY_RESTORED",
        entityType: "Itinerary",
        entityId: cur.id,
        before: { archived: !archive } as Prisma.InputJsonObject,
        after: { archived: archive } as Prisma.InputJsonObject,
        reason,
      });
      return this.loadInTx(tx, p.organizationId, cur.id);
    });
    return this.toDetail(p, row);
  }

  /** Replaces the rows of one option's day plan. Only this itinerary's days are touched. */
  private async writeDays(
    tx: Tx,
    organizationId: string,
    itineraryId: string,
    plan: PlanDayValues[],
  ): Promise<void> {
    await tx.itineraryDay.deleteMany({ where: { itineraryId, organizationId } });
    for (const [i, day] of plan.entries()) {
      const created = await tx.itineraryDay.create({
        data: {
          organizationId,
          itineraryId,
          dayNo: i + 1,
          title: day.title,
          description: day.description,
          overnightCity: day.overnightCity,
        },
        select: { id: true },
      });
      if (day.items.length > 0) {
        await tx.itineraryItem.createMany({
          data: day.items.map((it, j) => ({
            organizationId,
            dayId: created.id,
            sortOrder: j,
            kind: it.kind,
            hotelId: it.hotelId,
            vehicleId: it.vehicleId,
            nights: it.nights,
            rooms: it.rooms,
            mealPlan: it.mealPlan,
            roomDescription: it.roomDescription,
            title: it.title,
            description: it.description,
          })),
        });
      }
    }
  }

  /** The detail view for one caller: allowedActions follow the caller's scope and both archive states. */
  private async toDetail(p: Principal, row: ItineraryDetailRow): Promise<ItineraryDetail> {
    const [edit, remove] = await Promise.all([
      this.access.canAccess(p, "itineraries.edit", row),
      this.access.canAccess(p, "itineraries.delete", row),
    ]);
    const refs = referencedIds(row);
    const avail = await availabilityOf(
      this.prisma,
      p.organizationId,
      refs.hotelIds,
      refs.vehicleIds,
    );
    const closed = enquiryClosed({
      archivedAt: row.enquiry.archivedAt,
      customerArchivedAt: row.enquiry.customer.archivedAt,
    });
    const allowed = allowedActionsOf(row, closed, {
      edit,
      remove,
      duplicate: can(p, "itineraries.create"),
    });
    return detailOf(row, avail, allowed);
  }

  /** The row of one itinerary, read inside the caller's transaction (after its lock). */
  private async loadInTx(tx: Tx, organizationId: string, id: string): Promise<ItineraryDetailRow> {
    return tx.itinerary.findUniqueOrThrow({
      where: { id, organizationId },
      include: ITINERARY_DETAIL_INCLUDE,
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

/** The default title of a copy: the source title with a suffix, within the title limit. */
export function copyTitle(source: string): string {
  return `${source}${COPY_SUFFIX}`.slice(0, TITLE_MAX);
}
