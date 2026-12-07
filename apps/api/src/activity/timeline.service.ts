/**
 * GET /customers/:id/timeline (CRM-2-BE, D-068; orchestrator-owned visibility and pagination).
 *
 * 1. The customer is loaded within the caller's customers.view scope (404 otherwise, like a
 *    missing, foreign or malformed id).
 * 2. Visibility is applied IN SQL before the page is cut: only event types whose access facts this
 *    service can compute, and only sensitivities the viewer may see. Both lists are derived from
 *    `canSeeTimelineEvent` itself, so the SQL cannot drift from the shared rule.
 * 3. `canSeeTimelineEvent` then re-checks every row (the final authority). Should it ever drop a
 *    row, the next rows are fetched, so a page still holds `limit` visible items unless none are
 *    left: a short page never hints at hidden events.
 * 4. Each row becomes its strict per-type view; employee names are read now (current names).
 *
 * Facts for the CRM-2-BE event types: the related record is the customer itself (already in scope)
 * and none of them can be private. Types produced later (notes, enquiries, tasks…) need their own
 * current-state facts (related-record scope, private audience); until their producers add them
 * here, rows of those types are never served, owner included (fail closed).
 */
import { Inject, Injectable } from "@nestjs/common";
import {
  canSeeTimelineEvent,
  decodeTimelineCursor,
  encodeTimelineCursor,
  EVENT_SENSITIVITIES,
  TIMELINE_MODULES,
  timelineAccessFor,
  type EventSensitivity,
  type TimelineEventAccess,
  type TimelineItem,
  type TimelineKey,
  type TimelineQuery,
  type TimelineResult,
  type TimelineViewer,
} from "@ghar/contracts";
import { can, type Principal } from "../access/access-core";
import { CustomerAccessService } from "../customers/customer-access.service";
import { PrismaService } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { STORED_PAYLOADS, WRITABLE_EVENT_TYPES, type WritableEventType } from "./activity-writer";

const ROW_SELECT = {
  id: true,
  eventType: true,
  sensitivity: true,
  occurredAt: true,
  actorId: true,
  enquiryId: true,
  payload: true,
} satisfies Prisma.ActivityEventSelect;
type EventRow = Prisma.ActivityEventGetPayload<{ select: typeof ROW_SELECT }>;

/** Event types whose facts this service computes: the ones CRM-2-BE writes. */
const READABLE_TYPES: readonly WritableEventType[] = [...WRITABLE_EVENT_TYPES];
const isReadable = (t: string): t is WritableEventType =>
  (READABLE_TYPES as readonly string[]).includes(t);

const rank = (s: EventSensitivity) => EVENT_SENSITIVITIES.indexOf(s);
/** The stricter of the stored and registered sensitivity (a row can never loosen its type). */
const stricter = (a: EventSensitivity, b: EventSensitivity) => (rank(a) >= rank(b) ? a : b);

export function timelineViewerOf(p: Principal): TimelineViewer {
  return {
    employeeId: p.employeeId,
    isOwner: p.isOwner,
    viewModules: new Set(TIMELINE_MODULES.filter((m) => can(p, `${m}.view`))),
    sensitive: p.sensitive,
  };
}

/** Facts of one CRM-2-BE row: related record = the customer (in scope), never private. */
function accessOf(row: { eventType: string; sensitivity: EventSensitivity }): TimelineEventAccess {
  if (!isReadable(row.eventType)) throw new Error(`unreadable event type ${row.eventType}`);
  const a = timelineAccessFor(row.eventType, { relatedVisible: true, privateTo: null });
  return { ...a, sensitivity: stricter(a.sensitivity, row.sensitivity) };
}

/** SQL filter lists, each value admitted only if the shared rule admits it. */
export function sqlVisibility(viewer: TimelineViewer) {
  const types = READABLE_TYPES.filter((t) =>
    canSeeTimelineEvent(viewer, timelineAccessFor(t, { relatedVisible: true, privateTo: null })),
  );
  const sensitivities = EVENT_SENSITIVITIES.filter((s) =>
    canSeeTimelineEvent(viewer, {
      sensitivity: s,
      module: "customers",
      relatedVisible: true,
      privateTo: null,
    }),
  );
  return { types, sensitivities };
}

const keyOf = (r: EventRow): TimelineKey => ({
  occurredAt: r.occurredAt.toISOString(),
  id: r.id,
});

/** Rows strictly after `k` in timeline order (occurredAt desc, id desc). */
function afterKey(k: TimelineKey): Prisma.ActivityEventWhereInput {
  const at = new Date(k.occurredAt);
  return { OR: [{ occurredAt: { lt: at } }, { occurredAt: at, id: { lt: k.id } }] };
}

@Injectable()
export class TimelineService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CustomerAccessService) private readonly access: CustomerAccessService,
  ) {}

  async list(p: Principal, customerId: string, q: TimelineQuery): Promise<TimelineResult> {
    await this.access.loadScoped(p, "customers.view", customerId);
    const viewer = timelineViewerOf(p);
    const { types, sensitivities } = sqlVisibility(viewer);
    if (types.length === 0 || sensitivities.length === 0) return { items: [], nextCursor: null };

    const want = q.limit + 1; // one extra visible row tells whether another page exists
    const visible: EventRow[] = [];
    let after: TimelineKey | null = q.cursor ? decodeTimelineCursor(q.cursor) : null;
    for (;;) {
      const take = want - visible.length;
      const batch = await this.prisma.activityEvent.findMany({
        where: {
          organizationId: p.organizationId,
          customerId,
          eventType: { in: types },
          sensitivity: { in: sensitivities },
          ...(after ? afterKey(after) : {}),
        },
        orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
        take,
        select: ROW_SELECT,
      });
      for (const r of batch) if (canSeeTimelineEvent(viewer, accessOf(r))) visible.push(r);
      const last = batch.at(-1);
      if (visible.length >= want || batch.length < take || !last) break;
      after = keyOf(last);
    }

    const page = visible.slice(0, q.limit);
    const lastShown = page.at(-1);
    const nextCursor =
      visible.length > q.limit && lastShown ? encodeTimelineCursor(keyOf(lastShown)) : null;
    const names = await this.employeeNames(p.organizationId, page);
    return { items: page.map((r) => toItem(r, names)), nextCursor };
  }

  private async employeeNames(organizationId: string, rows: EventRow[]) {
    const ids = new Set<string>();
    for (const r of rows) {
      if (r.actorId) ids.add(r.actorId);
      for (const id of employeeIdsIn(r)) ids.add(id);
    }
    const found = await this.prisma.employee.findMany({
      where: { organizationId, id: { in: [...ids] } },
      select: { id: true, name: true },
    });
    return new Map(found.map((e) => [e.id, e.name]));
  }
}

function employeeIdsIn(r: EventRow): string[] {
  const t = r.eventType as WritableEventType;
  switch (t) {
    case "customer.owner_changed": {
      const d = STORED_PAYLOADS[t].parse(r.payload);
      return d.fromEmployeeId ? [d.fromEmployeeId, d.toEmployeeId] : [d.toEmployeeId];
    }
    case "customer.access_requested":
    case "customer.access_approved":
    case "customer.access_rejected":
    case "customer.access_cancelled":
      return [STORED_PAYLOADS[t].parse(r.payload).requesterId];
    default:
      return [];
  }
}

/** Explicit per-type serializer: stored payload → strict view. Never copies the payload. */
function toItem(r: EventRow, names: ReadonlyMap<string, string>): TimelineItem {
  const ref = (employeeId: string) => {
    const name = names.get(employeeId);
    if (name === undefined) throw new Error(`employee ${employeeId} not found`);
    return { employeeId, name };
  };
  const envelope = {
    id: r.id,
    occurredAt: r.occurredAt.toISOString(),
    actor: r.actorId ? ref(r.actorId) : null,
    enquiryId: r.enquiryId,
  };
  const t = r.eventType as WritableEventType;
  switch (t) {
    case "customer.created": {
      const d = STORED_PAYLOADS[t].parse(r.payload);
      return { ...envelope, type: t, data: { displayName: d.displayName, type: d.type } };
    }
    case "customer.updated": {
      const d = STORED_PAYLOADS[t].parse(r.payload);
      return { ...envelope, type: t, data: { changedFields: [...d.changedFields] } };
    }
    case "customer.archived":
    case "customer.restored":
      STORED_PAYLOADS[t].parse(r.payload);
      return { ...envelope, type: t, data: {} };
    case "customer.owner_changed": {
      const d = STORED_PAYLOADS[t].parse(r.payload);
      return {
        ...envelope,
        type: t,
        data: { from: d.fromEmployeeId ? ref(d.fromEmployeeId) : null, to: ref(d.toEmployeeId) },
      };
    }
    case "customer.access_requested":
    case "customer.access_approved":
    case "customer.access_rejected":
    case "customer.access_cancelled": {
      const d = STORED_PAYLOADS[t].parse(r.payload);
      return {
        ...envelope,
        type: t,
        data: { requestId: d.requestId, requester: ref(d.requesterId) },
      };
    }
  }
  // Unreachable: rows of other types are filtered out in SQL and by accessOf.
  throw new Error(`no serializer for ${String(r.eventType)}`);
}
