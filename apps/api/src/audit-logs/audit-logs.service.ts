import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AUDIT_CATEGORIES, auditQuerySchema } from "@ghar/contracts";
import {
  AUDIT_ACTIONS,
  type AuditEvent,
  RESOURCE_TYPE_MODULE,
  auditEventSchema,
  cursorResultSchema,
  idSchema,
  type Module,
} from "@ghar/contracts";
import type { z } from "zod";
import { type Principal } from "../access/access-core";
import { InvalidInputException } from "../access/exceptions";
import { PrismaService } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";

type AuditQuery = z.output<typeof auditQuerySchema>;
type AuditCategory = (typeof AUDIT_CATEGORIES)[number];
interface RegistryEntry {
  category: AuditCategory;
  module: Module | null;
}

/** Read-only view over the append-only AuditLog. There are deliberately no write routes. */
const REGISTRY = AUDIT_ACTIONS as Record<string, RegistryEntry | undefined>;
const RESOURCE_MODULE = RESOURCE_TYPE_MODULE as Record<string, Module | undefined>;
const ASSIGNMENT_PREFIX = "ASSIGNMENT_";
const ALL_REGISTERED = Object.keys(AUDIT_ACTIONS);

const AUDIT_INCLUDE = {
  actor: { select: { employee: { select: { name: true } } } },
} satisfies Prisma.AuditLogInclude;
type AuditRow = Prisma.AuditLogGetPayload<{ include: typeof AUDIT_INCLUDE }>;

const cursorPattern = /^([^|]+)\|([0-9a-f-]{36})$/i;

function encodeCursor(at: Date, id: string): string {
  return Buffer.from(`${at.toISOString()}|${id}`, "utf8").toString("base64url");
}

function invalidCursor(): InvalidInputException {
  return new InvalidInputException([
    { path: "cursor", code: "invalid_cursor", message: "Cursor is not valid" },
  ]);
}

function decodeCursor(cursor: string): { at: Date; id: string } {
  const raw = Buffer.from(cursor, "base64url").toString("utf8");
  if (Buffer.from(raw, "utf8").toString("base64url") !== cursor) throw invalidCursor();
  const m = cursorPattern.exec(raw);
  if (!m) throw invalidCursor();
  const at = new Date(m[1] ?? "");
  const id = m[2] ?? "";
  if (Number.isNaN(at.getTime()) || !idSchema.safeParse(id).success) throw invalidCursor();
  return { at, id };
}

function registryEntry(action: string): RegistryEntry | undefined {
  return Object.prototype.hasOwnProperty.call(REGISTRY, action) ? REGISTRY[action] : undefined;
}

/** For ASSIGNMENT_* rows the module comes from the resource type recorded in `after`. */
function resourceModule(after: unknown): Module | null {
  if (typeof after !== "object" || after === null || !("resourceType" in after)) return null;
  const rt = after.resourceType;
  if (typeof rt !== "string") return null;
  return Object.prototype.hasOwnProperty.call(RESOURCE_MODULE, rt)
    ? (RESOURCE_MODULE[rt] ?? null)
    : null;
}

function toEvent(r: AuditRow): AuditEvent {
  const reg = registryEntry(r.action);
  const category: AuditCategory = reg?.category ?? "system";
  const module = r.action.startsWith(ASSIGNMENT_PREFIX)
    ? resourceModule(r.after)
    : (reg?.module ?? null);
  return auditEventSchema.parse({
    id: r.id,
    at: r.at.toISOString(),
    action: r.action,
    category,
    module,
    actorUserId: r.actorUserId,
    actorName: r.actor?.employee?.name ?? null,
    entityType: r.entityType,
    entityId: r.entityId,
    before: r.before ?? null,
    after: r.after ?? null,
    reason: r.reason,
    requestId: r.requestId,
  });
}

/** Actions whose registry category matches; "system" also covers any action missing from the registry. */
function actionsForCategory(category: AuditCategory): Prisma.AuditLogWhereInput | null {
  if (category === "system") {
    const known = Object.entries(AUDIT_ACTIONS)
      .filter(([, v]) => v.category === "system")
      .map(([k]) => k);
    return {
      OR: [{ action: { in: known } }, { action: { notIn: ALL_REGISTERED } }],
    };
  }
  const actions = Object.entries(AUDIT_ACTIONS)
    .filter(([, v]) => v.category === category)
    .map(([k]) => k);
  return actions.length > 0 ? { action: { in: actions } } : null;
}

/**
 * Module filter: registry actions whose module matches, OR ASSIGNMENT_* rows whose after.resourceType
 * maps to that module (assignments carry module null in the registry).
 */
function actionsForModule(module: Module): Prisma.AuditLogWhereInput | null {
  const branches: Prisma.AuditLogWhereInput[] = [];
  const actions = Object.entries(AUDIT_ACTIONS)
    .filter(([, v]) => v.module === module)
    .map(([k]) => k);
  if (actions.length > 0) branches.push({ action: { in: actions } });
  const resourceTypes = Object.entries(RESOURCE_TYPE_MODULE)
    .filter(([, m]) => m === module)
    .map(([k]) => k);
  if (resourceTypes.length > 0) {
    branches.push({
      AND: [
        { action: { startsWith: ASSIGNMENT_PREFIX } },
        {
          OR: resourceTypes.map((rt) => ({
            after: { path: ["resourceType"], equals: rt },
          })),
        },
      ],
    });
  }
  return branches.length > 0 ? { OR: branches } : null;
}

@Injectable()
export class AuditLogsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async list(p: Principal, q: AuditQuery) {
    const where: Prisma.AuditLogWhereInput[] = [{ organizationId: p.organizationId }];
    const matchNothing = { id: { in: [] } } satisfies Prisma.AuditLogWhereInput;

    if (q.actorEmployeeId) {
      const actor = await this.prisma.employee.findFirst({
        where: { id: q.actorEmployeeId, organizationId: p.organizationId },
        select: { userId: true },
      });
      if (!actor) return { items: [], nextCursor: null };
      where.push({ actorUserId: actor.userId });
    }
    if (q.employeeId) where.push({ entityType: "Employee", entityId: q.employeeId });
    if (q.action) where.push({ action: q.action });
    if (q.category) where.push(actionsForCategory(q.category) ?? matchNothing);
    if (q.module) where.push(actionsForModule(q.module) ?? matchNothing);
    if (q.from || q.to) {
      where.push({
        at: {
          ...(q.from ? { gte: new Date(q.from) } : {}),
          ...(q.to ? { lte: new Date(q.to) } : {}),
        },
      });
    }
    if (q.cursor) {
      const { at, id } = decodeCursor(q.cursor);
      where.push({ OR: [{ at: { lt: at } }, { at, id: { lt: id } }] });
    }

    const rows = await this.prisma.auditLog.findMany({
      where: { AND: where },
      include: AUDIT_INCLUDE,
      orderBy: [{ at: "desc" }, { id: "desc" }],
      take: q.limit + 1,
    });
    const hasMore = rows.length > q.limit;
    const page = hasMore ? rows.slice(0, q.limit) : rows;
    const last = page[page.length - 1];
    return cursorResultSchema(auditEventSchema).parse({
      items: page.map(toEvent),
      nextCursor: hasMore && last ? encodeCursor(last.at, last.id) : null,
    });
  }

  async get(p: Principal, id: string): Promise<AuditEvent> {
    const row = await this.prisma.auditLog.findFirst({
      where: { id, organizationId: p.organizationId },
      include: AUDIT_INCLUDE,
    });
    if (!row) throw new NotFoundException();
    return toEvent(row);
  }
}
