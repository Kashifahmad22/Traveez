/**
 * Itinerary templates (ENG-3-BE, D-089). Reads are organisation-wide for `itineraries.view` holders
 * (foreign or missing id → 404). Changes go through the creator-or-scope-all rule (403 naming the
 * key), then one transaction: row lock (FOR UPDATE), version check, state guards, write, AuditLog row.
 * A unique violation of the active-name index is 422 duplicate_name. Audit rows carry ids, names and
 * changed field names only: never descriptions, summaries, inclusions, exclusions or day text.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type {
  createItineraryTemplateRequestSchema,
  ItineraryTemplateDetail,
  ItineraryTemplateSummary,
  itineraryTemplateListQuerySchema,
  replaceItineraryTemplateDaysRequestSchema,
  UpdateItineraryTemplateRequest,
} from "@ghar/contracts";
import type { z } from "zod";
import { can, type Principal } from "../access/access-core";
import { VersionConflictException } from "../access/exceptions";
import { AuditService } from "../audit/audit.service";
import type { CrmMeta } from "../crm/crm-common";
import { PrismaService, type Tx } from "../db/prisma.service";
import { Prisma } from "../generated/prisma/client";
import { ItineraryAccessService } from "../itineraries/itinerary-access.service";
import {
  assertCatalogAvailable,
  planCounts,
  planFromInput,
  planFromRows,
  samePlan,
} from "../itineraries/itinerary-plan";
import { assertCanChangeTemplate, canChangeTemplate } from "./itinerary-template-access";
import {
  assertPlanSelectable,
  planRefs,
  storedPlan,
  templateRule,
  toStoredDays,
} from "./itinerary-template-plan";
import {
  detailOf,
  summaryOf,
  TEMPLATE_INCLUDE,
  templateActions,
  type TemplateRow,
} from "./itinerary-template-views";

type CreateRequest = z.output<typeof createItineraryTemplateRequestSchema>;
type ReplaceDaysRequest = z.output<typeof replaceItineraryTemplateDaysRequestSchema>;
type ListQuery = z.output<typeof itineraryTemplateListQuerySchema>;

export interface TemplateListPage {
  items: ItineraryTemplateSummary[];
  page: number;
  pageSize: number;
  total: number;
}

const DUPLICATE_MESSAGE = "A template with this name already exists";
const EDITABLE_FIELDS = [
  "name",
  "description",
  "tags",
  "destinations",
  "nights",
  "summary",
  "inclusions",
  "exclusions",
] as const;

/** A PostgreSQL unique violation (Prisma P2002): the active-name index. */
function isUniqueViolation(e: unknown): boolean {
  return typeof e === "object" && e !== null && "code" in e && e.code === "P2002";
}

/**
 * The text match of the list: name, tag or destination contains `q`, case-insensitive. LIKE wildcards
 * in `q` are escaped (PostgreSQL's default LIKE escape is the backslash).
 */
function textMatches(q: string): Prisma.Sql {
  const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return Prisma.sql`(t."name" ILIKE ${pattern}
    OR EXISTS (SELECT 1 FROM unnest(t."tags") AS tg(v) WHERE tg.v ILIKE ${pattern})
    OR EXISTS (SELECT 1 FROM unnest(t."destinations") AS dn(v) WHERE dn.v ILIKE ${pattern}))`;
}

@Injectable()
export class ItineraryTemplatesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ItineraryAccessService) private readonly itineraries: ItineraryAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Every active (or, with includeArchived, every) template of the organisation, by name. */
  async list(p: Principal, q: ListQuery): Promise<TemplateListPage> {
    const filters: Prisma.Sql[] = [Prisma.sql`t."organizationId" = ${p.organizationId}::uuid`];
    if (!q.includeArchived) filters.push(Prisma.sql`t."archivedAt" IS NULL`);
    if (q.q) filters.push(textMatches(q.q));
    const where = Prisma.join(filters, " AND ");

    const [countRows, idRows] = await Promise.all([
      this.prisma.$queryRaw<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM "ItineraryTemplate" t WHERE ${where}`,
      this.prisma.$queryRaw<{ id: string }[]>`
        SELECT t."id" FROM "ItineraryTemplate" t WHERE ${where}
         ORDER BY t."name" ASC, t."id" ASC
         LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`,
    ]);
    const rows = await this.prisma.itineraryTemplate.findMany({
      where: { organizationId: p.organizationId, id: { in: idRows.map((r) => r.id) } },
      include: TEMPLATE_INCLUDE,
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const items = idRows.flatMap((r) => {
      const row = byId.get(r.id);
      return row ? [summaryOf(row, this.actionsOf(p, row))] : [];
    });
    return { items, page: q.page, pageSize: q.pageSize, total: countRows[0]?.n ?? 0 };
  }

  async get(p: Principal, id: string): Promise<ItineraryTemplateDetail> {
    return this.toDetail(p, await this.loadRow(p, id));
  }

  /**
   * A new template from an option the caller can see (itineraries.view record scope and the enquiry
   * under enquiries.view; otherwise 404). Its destinations, nights, summary, inclusions, exclusions and
   * day plan are copied; an unavailable hotel or vehicle in the option → 422 contains_unavailable_items.
   */
  async create(p: Principal, b: CreateRequest, meta: CrmMeta): Promise<ItineraryTemplateDetail> {
    const src = await this.itineraries.loadScoped(p, "itineraries.view", b.sourceItineraryId);
    if (src.archivedAt !== null) {
      throw templateRule("record_archived", "Restore the itinerary before saving it as a template");
    }
    const plan = planFromRows(src.days);
    const id = await this.write(() =>
      this.prisma.$transaction(async (tx) => {
        await assertPlanSelectable(
          tx,
          p.organizationId,
          plan,
          "The itinerary uses a hotel or vehicle that is no longer available",
        );
        const created = await tx.itineraryTemplate.create({
          data: {
            organizationId: p.organizationId,
            name: b.name,
            description: b.description ?? null,
            tags: b.tags,
            destinations: [...src.destinations],
            nights: src.nights,
            summary: src.summary,
            inclusions: [...src.inclusions],
            exclusions: [...src.exclusions],
            days: toStoredDays(plan),
            createdById: p.employeeId,
          },
          select: { id: true },
        });
        await this.audit.record(tx, {
          ...this.auditBase(p, meta),
          action: "ITINERARY_TEMPLATE_CREATED",
          entityType: "ItineraryTemplate",
          entityId: created.id,
          after: {
            name: b.name,
            sourceItineraryId: src.id,
            ...planCounts(plan),
          } as Prisma.InputJsonObject,
        });
        return created.id;
      }),
    );
    return this.get(p, id);
  }

  /** Header fields of one template. Writes nothing when nothing changes. */
  async update(
    p: Principal,
    id: string,
    b: UpdateItineraryTemplateRequest,
    meta: CrmMeta,
  ): Promise<ItineraryTemplateDetail> {
    const cur = await this.loadRow(p, id);
    assertCanChangeTemplate(p, "itineraries.edit", cur);
    await this.write(() =>
      this.prisma.$transaction(async (tx) => {
        const lock = await this.lockRow(tx, p.organizationId, id);
        if (b.expectedVersion !== lock.version) {
          throw new VersionConflictException(String(lock.version));
        }
        if (lock.archivedAt !== null) {
          throw templateRule("record_archived", "Restore the template before changing it");
        }
        const stored = await tx.itineraryTemplate.findUniqueOrThrow({
          where: { id, organizationId: p.organizationId },
          include: TEMPLATE_INCLUDE,
        });
        const next = {
          name: b.name ?? stored.name,
          description: b.description === undefined ? stored.description : b.description,
          tags: b.tags ?? stored.tags,
          destinations: b.destinations ?? stored.destinations,
          nights: b.nights ?? stored.nights,
          summary: b.summary === undefined ? stored.summary : b.summary,
          inclusions: b.inclusions ?? stored.inclusions,
          exclusions: b.exclusions ?? stored.exclusions,
        };
        const changed = EDITABLE_FIELDS.filter(
          (f) => JSON.stringify(stored[f]) !== JSON.stringify(next[f]),
        );
        if (changed.length === 0) return;

        const res = await tx.itineraryTemplate.updateMany({
          where: { id, organizationId: p.organizationId, version: b.expectedVersion },
          data: { ...next, version: { increment: 1 } },
        });
        if (res.count === 0) throw new VersionConflictException(String(lock.version));
        await this.audit.record(tx, {
          ...this.auditBase(p, meta),
          action: "ITINERARY_TEMPLATE_UPDATED",
          entityType: "ItineraryTemplate",
          entityId: id,
          after: { changedFields: [...changed] } as Prisma.InputJsonObject,
        });
      }),
    );
    return this.get(p, id);
  }

  /**
   * Replaces the whole day plan of this template. A hotel or vehicle new to the plan must be
   * selectable (400 catalog_item_not_available at its path); ones already in it may stay.
   */
  async replaceDays(
    p: Principal,
    id: string,
    b: ReplaceDaysRequest,
    meta: CrmMeta,
  ): Promise<ItineraryTemplateDetail> {
    const cur = await this.loadRow(p, id);
    assertCanChangeTemplate(p, "itineraries.edit", cur);
    const plan = planFromInput(b.days);
    await this.write(() =>
      this.prisma.$transaction(async (tx) => {
        const lock = await this.lockRow(tx, p.organizationId, id);
        if (b.expectedVersion !== lock.version) {
          throw new VersionConflictException(String(lock.version));
        }
        if (lock.archivedAt !== null) {
          throw templateRule("record_archived", "Restore the template before changing it");
        }
        const stored = await tx.itineraryTemplate.findUniqueOrThrow({
          where: { id, organizationId: p.organizationId },
          select: { days: true },
        });
        const current = storedPlan(stored.days);
        await assertCatalogAvailable(tx, p.organizationId, plan, planRefs(current));
        if (samePlan(current, plan)) return;

        const res = await tx.itineraryTemplate.updateMany({
          where: { id, organizationId: p.organizationId, version: b.expectedVersion },
          data: { days: toStoredDays(plan), version: { increment: 1 } },
        });
        if (res.count === 0) throw new VersionConflictException(String(lock.version));
        await this.audit.record(tx, {
          ...this.auditBase(p, meta),
          action: "ITINERARY_TEMPLATE_DAYS_UPDATED",
          entityType: "ItineraryTemplate",
          entityId: id,
          after: { ...planCounts(plan), changedFields: ["days"] } as Prisma.InputJsonObject,
        });
      }),
    );
    return this.get(p, id);
  }

  async archive(
    p: Principal,
    id: string,
    expectedVersion: number,
    reason: string,
    meta: CrmMeta,
  ): Promise<ItineraryTemplateDetail> {
    await this.setArchived(p, id, true, expectedVersion, reason, meta);
    return this.get(p, id);
  }

  async restore(
    p: Principal,
    id: string,
    expectedVersion: number,
    reason: string,
    meta: CrmMeta,
  ): Promise<ItineraryTemplateDetail> {
    await this.setArchived(p, id, false, expectedVersion, reason, meta);
    return this.get(p, id);
  }

  private async setArchived(
    p: Principal,
    id: string,
    archive: boolean,
    expectedVersion: number,
    reason: string,
    meta: CrmMeta,
  ): Promise<void> {
    const cur = await this.loadRow(p, id);
    assertCanChangeTemplate(p, "itineraries.delete", cur);
    await this.write(() =>
      this.prisma.$transaction(async (tx) => {
        const lock = await this.lockRow(tx, p.organizationId, id);
        if (expectedVersion !== lock.version) {
          throw new VersionConflictException(String(lock.version));
        }
        if (archive && lock.archivedAt !== null) {
          throw templateRule("already_archived", "The template is already archived");
        }
        if (!archive && lock.archivedAt === null) {
          throw templateRule("not_archived", "The template is not archived");
        }
        const res = await tx.itineraryTemplate.updateMany({
          where: {
            id,
            organizationId: p.organizationId,
            version: expectedVersion,
            archivedAt: archive ? null : { not: null },
          },
          data: {
            archivedAt: archive ? new Date() : null,
            archiveReason: archive ? reason : null,
            version: { increment: 1 },
          },
        });
        if (res.count === 0) throw new VersionConflictException(String(lock.version));
        await this.audit.record(tx, {
          ...this.auditBase(p, meta),
          action: archive ? "ITINERARY_TEMPLATE_ARCHIVED" : "ITINERARY_TEMPLATE_RESTORED",
          entityType: "ItineraryTemplate",
          entityId: id,
          before: { archived: !archive } as Prisma.InputJsonObject,
          after: { archived: archive } as Prisma.InputJsonObject,
          reason,
        });
      }),
    );
  }

  /** The template of the caller's organisation (404 when missing or foreign). Organisation-wide read. */
  private async loadRow(p: Principal, id: string): Promise<TemplateRow> {
    const row = await this.prisma.itineraryTemplate.findFirst({
      where: { id, organizationId: p.organizationId },
      include: TEMPLATE_INCLUDE,
    });
    if (!row) throw new NotFoundException();
    return row;
  }

  /** Locks the template row FOR UPDATE; 404 when missing (the state is read under the lock). */
  private async lockRow(
    tx: Tx,
    organizationId: string,
    id: string,
  ): Promise<{ version: number; archivedAt: Date | null }> {
    const rows = await tx.$queryRaw<{ version: number; archivedAt: Date | null }[]>`
      SELECT "version", "archivedAt"
        FROM "ItineraryTemplate"
       WHERE "id" = ${id}::uuid AND "organizationId" = ${organizationId}::uuid
         FOR UPDATE`;
    const row = rows[0];
    if (!row) throw new NotFoundException();
    return row;
  }

  /** Maps a unique violation of the active-name index to 422 duplicate_name. */
  private async write<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (isUniqueViolation(e)) throw templateRule("duplicate_name", DUPLICATE_MESSAGE);
      throw e;
    }
  }

  private actionsOf(p: Principal, row: TemplateRow) {
    return templateActions(row.archivedAt !== null, {
      edit: canChangeTemplate(p, "itineraries.edit", row) && can(p, "itineraries.edit"),
      remove: canChangeTemplate(p, "itineraries.delete", row) && can(p, "itineraries.delete"),
    });
  }

  private async toDetail(p: Principal, row: TemplateRow): Promise<ItineraryTemplateDetail> {
    return detailOf(this.prisma, row, this.actionsOf(p, row));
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
