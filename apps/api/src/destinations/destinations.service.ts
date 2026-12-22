/**
 * Managed destination list (SUP-4-BE, D-087). Organisation reference data: no record scope, so every
 * decision is the organisation check plus the route's `settings.*` permission (set by the controller).
 * A foreign or missing id is the same 404. Every mutation runs in one transaction with a row lock
 * (FOR UPDATE on the place, FOR SHARE on the parent it is written under) and writes its AuditLog row
 * in that transaction. Audit rows carry ids, types, country codes and changed field names only.
 */
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  type CreateDestinationRequest,
  type Destination,
  type DestinationListQuery,
  type DestinationType,
  type UpdateDestinationRequest,
  destinationParentAllowed,
  HOME_COUNTRY,
} from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { VersionConflictException } from "../access/exceptions";
import { AuditService } from "../audit/audit.service";
import type { CrmMeta } from "../crm/crm-common";
import { PrismaService, type Tx } from "../db/prisma.service";
import { Prisma } from "../generated/prisma/client";
import {
  DESTINATION_INCLUDE,
  destinationRule,
  destinationViewOf,
  type DestinationRow,
  nameOrAliasContains,
  PATH_FROM,
  PATH_TEXT,
} from "./destinations-sql";

export interface DestinationListPage {
  items: Destination[];
  page: number;
  pageSize: number;
  total: number;
}

interface ParentLock {
  id: string;
  type: DestinationType;
  countryCode: string;
  archivedAt: Date | null;
}

interface LockedDestination {
  id: string;
  type: DestinationType;
  countryCode: string;
  parentId: string | null;
  version: number;
  archivedAt: Date | null;
  aliases: string[];
  name: string;
}

/** A PostgreSQL unique violation (Prisma P2002, or the raw 23505): the active-name index. */
function isUniqueViolation(e: unknown): boolean {
  return typeof e === "object" && e !== null && "code" in e && e.code === "P2002";
}

const DUPLICATE_MESSAGE = "A place with this name already exists under the same parent";

@Injectable()
export class DestinationsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(p: Principal, q: DestinationListQuery): Promise<DestinationListPage> {
    const org = p.organizationId;
    const filters: Prisma.Sql[] = [Prisma.sql`d."organizationId" = ${org}::uuid`];
    if (!q.includeArchived) filters.push(Prisma.sql`d."archivedAt" IS NULL`);
    if (q.type) filters.push(Prisma.sql`d."type" = ${q.type}::"DestinationType"`);
    if (q.parentId) filters.push(Prisma.sql`d."parentId" = ${q.parentId}::uuid`);
    if (q.domestic !== undefined) {
      filters.push(
        q.domestic
          ? Prisma.sql`d."countryCode" = ${HOME_COUNTRY}`
          : Prisma.sql`d."countryCode" <> ${HOME_COUNTRY}`,
      );
    }
    if (q.q) filters.push(nameOrAliasContains(q.q));
    const where = Prisma.join(filters, " AND ");

    const [countRows, pageRows] = await Promise.all([
      this.prisma.$queryRaw<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM "Destination" d WHERE ${where}`,
      this.prisma.$queryRaw<{ id: string; path: string }[]>`
        SELECT d."id", ${PATH_TEXT} AS path
          ${PATH_FROM}
         WHERE ${where}
         ORDER BY path ASC, d."id" ASC
         LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`,
    ]);
    const ids = pageRows.map((r) => r.id);
    const rows = await this.prisma.destination.findMany({
      where: { organizationId: org, id: { in: ids } },
      include: DESTINATION_INCLUDE,
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const items = pageRows.flatMap((r) => {
      const row = byId.get(r.id);
      return row ? [destinationViewOf(row as DestinationRow, r.path)] : [];
    });
    return {
      items,
      page: q.page,
      pageSize: q.pageSize,
      total: countRows[0]?.n ?? 0,
    };
  }

  async get(p: Principal, id: string): Promise<Destination> {
    const row = await this.prisma.destination.findFirst({
      where: { id, organizationId: p.organizationId },
      include: DESTINATION_INCLUDE,
    });
    if (!row) throw new NotFoundException();
    return destinationViewOf(row as DestinationRow, await this.pathOf(this.prisma, p, id));
  }

  async create(p: Principal, b: CreateDestinationRequest, meta: CrmMeta): Promise<Destination> {
    const org = p.organizationId;
    const id = await this.write(() =>
      this.prisma.$transaction(async (tx) => {
        let countryCode: string;
        let parentId: string | null = null;
        if (b.type === "COUNTRY") {
          countryCode = b.countryCode as string;
        } else {
          const parent = await this.lockParent(tx, org, b.parentId as string);
          if (!parent || parent.archivedAt !== null) throw parentNotAvailable();
          if (!destinationParentAllowed(parent.type, b.type)) throw parentRank();
          countryCode = parent.countryCode;
          parentId = parent.id;
        }
        const created = await tx.destination.create({
          data: {
            organizationId: org,
            type: b.type,
            name: b.name,
            aliases: b.aliases,
            parentId,
            countryCode,
            createdById: p.employeeId,
          },
          select: { id: true },
        });
        await this.audit.record(tx, {
          ...this.auditBase(p, meta),
          action: "DESTINATION_CREATED",
          entityType: "Destination",
          entityId: created.id,
          after: { type: b.type, countryCode, parentId } as Prisma.InputJsonObject,
        });
        return created.id;
      }),
    );
    return this.get(p, id);
  }

  async update(
    p: Principal,
    id: string,
    b: UpdateDestinationRequest,
    meta: CrmMeta,
  ): Promise<Destination> {
    const org = p.organizationId;
    await this.write(() =>
      this.prisma.$transaction(async (tx) => {
        const cur = await this.lockDestination(tx, org, id);
        if (cur.archivedAt !== null) {
          throw destinationRule("record_archived", "Restore the place before changing it");
        }
        if (b.expectedVersion !== cur.version) {
          throw new VersionConflictException(String(cur.version));
        }
        const next = {
          name: b.name ?? cur.name,
          aliases: b.aliases ?? cur.aliases,
          parentId: b.parentId === undefined ? cur.parentId : b.parentId,
        };
        const changed = (["name", "aliases", "parentId"] as const).filter(
          (f) => JSON.stringify(cur[f]) !== JSON.stringify(next[f]),
        );
        // A request that changes nothing writes nothing (the version is not bumped).
        if (changed.length === 0) return;

        if (changed.includes("parentId")) {
          if (cur.type === "COUNTRY") throw parentRank();
          const parent = await this.lockParent(tx, org, next.parentId as string);
          if (!parent || parent.archivedAt !== null) throw parentNotAvailable();
          // The country never changes, so a move keeps it: the new parent must share it.
          if (parent.countryCode !== cur.countryCode) throw parentNotAvailable();
          if (!destinationParentAllowed(parent.type, cur.type)) throw parentRank();
        }

        const res = await tx.destination.updateMany({
          where: { id, organizationId: org, version: b.expectedVersion, archivedAt: null },
          data: {
            name: next.name,
            aliases: next.aliases,
            parentId: next.parentId,
            version: { increment: 1 },
          },
        });
        if (res.count === 0) throw new VersionConflictException(String(cur.version));
        await this.audit.record(tx, {
          ...this.auditBase(p, meta),
          action: "DESTINATION_UPDATED",
          entityType: "Destination",
          entityId: id,
          after: { changedFields: changed } as Prisma.InputJsonObject,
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
  ): Promise<Destination> {
    await this.setArchived(p, id, true, expectedVersion, reason, meta);
    return this.get(p, id);
  }

  async restore(
    p: Principal,
    id: string,
    expectedVersion: number,
    reason: string,
    meta: CrmMeta,
  ): Promise<Destination> {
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
    const org = p.organizationId;
    await this.write(() =>
      this.prisma.$transaction(async (tx) => {
        const cur = await this.lockDestination(tx, org, id);
        if (archive && cur.archivedAt !== null) {
          throw destinationRule("already_archived", "The place is already archived");
        }
        if (!archive && cur.archivedAt === null) {
          throw destinationRule("not_archived", "The place is not archived");
        }
        if (expectedVersion !== cur.version)
          throw new VersionConflictException(String(cur.version));
        if (archive) {
          const active = await tx.destination.count({
            where: { organizationId: org, parentId: id, archivedAt: null },
          });
          if (active > 0) {
            throw destinationRule(
              "has_active_children",
              "Archive or move the places under this one first",
            );
          }
        } else if (cur.parentId !== null) {
          // A place comes back only while its parent is active (the share lock holds that state).
          const parent = await this.lockParent(tx, org, cur.parentId);
          if (!parent || parent.archivedAt !== null) {
            throw destinationRule("parent_archived", "Restore the parent before this place");
          }
        }
        const res = await tx.destination.updateMany({
          where: {
            id,
            organizationId: org,
            version: expectedVersion,
            archivedAt: archive ? null : { not: null },
          },
          data: {
            archivedAt: archive ? new Date() : null,
            archiveReason: archive ? reason : null,
            version: { increment: 1 },
          },
        });
        if (res.count === 0) throw new VersionConflictException(String(cur.version));
        await this.audit.record(tx, {
          ...this.auditBase(p, meta),
          action: archive ? "DESTINATION_ARCHIVED" : "DESTINATION_RESTORED",
          entityType: "Destination",
          entityId: id,
          reason,
        });
      }),
    );
  }

  /** Locks one destination of the organisation FOR UPDATE (404 when missing or foreign). */
  private async lockDestination(tx: Tx, org: string, id: string): Promise<LockedDestination> {
    const rows = await tx.$queryRaw<LockedDestination[]>`
      SELECT "id", "type", "countryCode", "parentId", "version", "archivedAt", "aliases", "name"
        FROM "Destination"
       WHERE "id" = ${id}::uuid AND "organizationId" = ${org}::uuid
         FOR UPDATE`;
    const row = rows[0];
    if (!row) throw new NotFoundException();
    return row;
  }

  /** Shares a parent of the organisation FOR SHARE, so it cannot be archived under the write. */
  private async lockParent(tx: Tx, org: string, parentId: string): Promise<ParentLock | null> {
    const rows = await tx.$queryRaw<ParentLock[]>`
      SELECT "id", "type", "countryCode", "archivedAt"
        FROM "Destination"
       WHERE "id" = ${parentId}::uuid AND "organizationId" = ${org}::uuid
         FOR SHARE`;
    return rows[0] ?? null;
  }

  /** Path text of one destination of the caller's organisation. */
  private async pathOf(
    db: Pick<PrismaService, "$queryRaw">,
    p: Principal,
    id: string,
  ): Promise<string> {
    const rows = await db.$queryRaw<{ path: string }[]>`
      SELECT ${PATH_TEXT} AS path
        ${PATH_FROM}
       WHERE d."id" = ${id}::uuid AND d."organizationId" = ${p.organizationId}::uuid`;
    return rows[0]?.path ?? "";
  }

  /** Maps a unique violation of the active-name index to 422 duplicate_name. */
  private async write<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (isUniqueViolation(e)) throw destinationRule("duplicate_name", DUPLICATE_MESSAGE);
      throw e;
    }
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

function parentNotAvailable(): never {
  throw destinationRule(
    "parent_not_available",
    "The parent is not available: it must be an active place of this organisation with the same country",
  );
}

function parentRank(): never {
  throw destinationRule(
    "parent_rank",
    "The parent must be of a higher rank (country, state, city, area)",
  );
}
