/**
 * GET /customers/:id/timeline (CRM-2-BE, D-068; CRM-3-BE facts D-070; orchestrator-owned).
 *
 * 1. The customer is loaded within the caller's customers.view scope (404 otherwise, like a
 *    missing, foreign or malformed id).
 * 2. Visibility is applied IN SQL before the page is cut: only event types whose access facts this
 *    service can compute, and only sensitivities the viewer may see. Both lists are derived from
 *    `canSeeTimelineEvent` itself, so the SQL cannot drift from the shared rule.
 * 3. `canSeeTimelineEvent` then re-checks every row (the final authority). Should it ever drop a
 *    row, the next rows are fetched, so a page still holds `limit` visible items unless none are
 *    left: a short page never hints at hidden events.
 * 4. Facts and views come from the records' CURRENT state (D-070). A traveller or interaction must
 *    still exist for its event to be served. A note's private audience is its author while the note
 *    is PRIVATE now, so a note made PRIVATE later also hides its earlier events from non-authors.
 * 5. Each row becomes its strict per-type view; employee names are read now (current names).
 *
 * Enquiry events (enquiry.*, D-072) are readable: their facts are the enquiry's CURRENT visibility
 * for the viewer (relatedVisible), and enquiry notes follow the note rules above. Task events
 * (task.*, D-081) use the task's CURRENT state: visible while the task is in the viewer's
 * followups.view scope (and its enquiry, if any, is visible); PRIVATE tasks are visible to their
 * creator and assignee only (privateTo). Their text (title, outcome, reason) is read from the task.
 */
import { Inject, Injectable } from "@nestjs/common";
import {
  canSeeTimelineEvent,
  decodeTimelineCursor,
  encodeTimelineCursor,
  EVENT_SENSITIVITIES,
  TIMELINE_EVENT_REGISTRY,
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
import { EnquiryAccessService } from "../enquiries/enquiry-access.service";
import { PrismaService } from "../db/prisma.service";
import type { Prisma } from "../generated/prisma/client";
import { STORED_PAYLOADS, WRITABLE_EVENT_TYPES, type WritableEventType } from "./activity-writer";
import { capText, excerptOf, TIMELINE_LONG_TEXT_MAX } from "./excerpt";
import { TaskAccessService } from "../tasks/task-access";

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

/** Event types whose facts this service computes: the ones CRM-2-BE and CRM-3-BE write. */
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

/** The record a CRM-3 event is about (its id is in the stored payload). */
interface RecordRef {
  kind: "traveller" | "interaction" | "note" | "task";
  id: string;
}

function recordRefOf(r: EventRow): RecordRef | null {
  const t = r.eventType as WritableEventType;
  switch (t) {
    case "traveller.added":
    case "traveller.updated":
    case "traveller.removed":
      return { kind: "traveller", id: STORED_PAYLOADS[t].parse(r.payload).travellerId };
    case "interaction.logged":
      return { kind: "interaction", id: STORED_PAYLOADS[t].parse(r.payload).interactionId };
    case "note.created":
    case "note.updated":
      return { kind: "note", id: STORED_PAYLOADS[t].parse(r.payload).noteId };
    case "task.created":
    case "task.updated":
    case "task.completed":
    case "task.cancelled":
    case "task.reassigned":
      return { kind: "task", id: STORED_PAYLOADS[t].parse(r.payload).taskId };
    default:
      return null;
  }
}

/** The current-state records one page is computed from (this customer's rows only). */
interface CurrentRecords {
  travellers: ReadonlyMap<string, { name: string }>;
  interactions: ReadonlyMap<string, { summary: string }>;
  notes: ReadonlyMap<
    string,
    {
      body: string;
      visibility: "PRIVATE" | "RECORD";
      authorId: string;
      updatedAt: Date;
      enquiryId: string | null;
    }
  >;
  /** Enquiries (of the rows' enquiryId values) inside the viewer's current enquiries.view scope. */
  enquiries: ReadonlySet<string>;
  /** Tasks of the rows, as they are now; `visible` = in the viewer's scope and enquiry visible. */
  tasks: ReadonlyMap<string, TaskCurrent>;
}

/** The current state of one task, read for its timeline events. */
interface TaskCurrent {
  title: string;
  dueAt: Date | null;
  outcome: string | null;
  cancelReason: string | null;
  isPrivate: boolean;
  /** Null for a payment reminder (created by the server). */
  createdById: string | null;
  assigneeId: string;
  assignee: { id: string; name: string };
  enquiryId: string | null;
  visible: boolean;
}

/** Facts of one row. CRM-2-BE rows: the related record is the customer (in scope), never private. */
function accessOf(row: EventRow, current: CurrentRecords): TimelineEventAccess {
  const t = row.eventType;
  if (!isReadable(t)) throw new Error(`unreadable event type ${t}`);
  const ref = recordRefOf(row);
  let facts: { relatedVisible: boolean; privateTo: string[] | null } = {
    relatedVisible: true,
    privateTo: null,
  };
  if (ref?.kind === "traveller") {
    facts = { relatedVisible: current.travellers.has(ref.id), privateTo: null };
  } else if (ref?.kind === "interaction") {
    facts = { relatedVisible: current.interactions.has(ref.id), privateTo: null };
  } else if (ref?.kind === "note") {
    const n = current.notes.get(ref.id);
    // The note's audience as it is NOW (D-070): PRIVATE means its author only. An enquiry note also
    // needs its enquiry visible (D-072 (8)).
    const privateNow = n !== undefined && n.visibility === "PRIVATE";
    facts = {
      relatedVisible:
        n !== undefined && (n.enquiryId === null || current.enquiries.has(n.enquiryId)),
      privateTo: privateNow ? [n.authorId] : null,
    };
  } else if (ref?.kind === "task") {
    const task = current.tasks.get(ref.id);
    // Private audience: creator and assignee (the owner's override is applied by the policy).
    facts = {
      relatedVisible: task !== undefined && task.visible,
      privateTo: task?.isPrivate
        ? [task.createdById, task.assigneeId].filter((x): x is string => x !== null)
        : null,
    };
  } else if (TIMELINE_EVENT_REGISTRY[t].module === "enquiries") {
    // enquiry.*: the enquiry is within the viewer's current enquiries.view scope (D-072 (8)).
    facts = { relatedVisible: current.enquiries.has(row.enquiryId ?? ""), privateTo: null };
  }
  const a = timelineAccessFor(t, facts);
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
    @Inject(EnquiryAccessService) private readonly enquiries: EnquiryAccessService,
    @Inject(TaskAccessService) private readonly tasks: TaskAccessService,
  ) {}

  async list(p: Principal, customerId: string, q: TimelineQuery): Promise<TimelineResult> {
    await this.access.loadScoped(p, "customers.view", customerId);
    return this.page(p, { customerId }, q);
  }

  /**
   * GET /enquiries/:id/timeline (CRM-4-BE): the same pipeline, restricted to this enquiry's events.
   * The enquiry is loaded within enquiries.view first (404 otherwise).
   */
  async listForEnquiry(p: Principal, enquiryId: string, q: TimelineQuery): Promise<TimelineResult> {
    const e = await this.enquiries.loadScoped(p, "enquiries.view", enquiryId);
    return this.page(p, { customerId: e.customerId, enquiryId }, q);
  }

  /** SQL pre-filter, policy re-check and full pages for one set of events (customer or enquiry). */
  private async page(
    p: Principal,
    scope: { customerId: string; enquiryId?: string },
    q: TimelineQuery,
  ): Promise<TimelineResult> {
    const viewer = timelineViewerOf(p);
    const { types, sensitivities } = sqlVisibility(viewer);
    if (types.length === 0 || sensitivities.length === 0) return { items: [], nextCursor: null };

    const want = q.limit + 1; // one extra visible row tells whether another page exists
    const visible: { row: EventRow; current: CurrentRecords }[] = [];
    let after: TimelineKey | null = q.cursor ? decodeTimelineCursor(q.cursor) : null;
    for (;;) {
      const take = want - visible.length;
      const batch = await this.prisma.activityEvent.findMany({
        where: {
          organizationId: p.organizationId,
          customerId: scope.customerId,
          ...(scope.enquiryId !== undefined ? { enquiryId: scope.enquiryId } : {}),
          eventType: { in: types },
          sensitivity: { in: sensitivities },
          ...(after ? afterKey(after) : {}),
        },
        orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
        take,
        select: ROW_SELECT,
      });
      const current = await this.loadCurrent(p, scope.customerId, batch);
      for (const r of batch) {
        if (canSeeTimelineEvent(viewer, accessOf(r, current))) visible.push({ row: r, current });
      }
      const last = batch.at(-1);
      if (visible.length >= want || batch.length < take || !last) break;
      after = keyOf(last);
    }

    const page = visible.slice(0, q.limit);
    const lastShown = page.at(-1);
    const nextCursor =
      visible.length > q.limit && lastShown ? encodeTimelineCursor(keyOf(lastShown.row)) : null;
    const names = await this.employeeNames(
      p.organizationId,
      page.map((x) => x.row),
    );
    return { items: page.map((x) => toItem(x.row, names, x.current)), nextCursor };
  }

  /** The current state of the CRM-3 records the batch refers to, within this customer. */
  private async loadCurrent(
    p: Principal,
    customerId: string,
    rows: readonly EventRow[],
  ): Promise<CurrentRecords> {
    const organizationId = p.organizationId;
    const ids = {
      traveller: new Set<string>(),
      interaction: new Set<string>(),
      note: new Set<string>(),
      task: new Set<string>(),
    };
    const enquiryIds = new Set<string>();
    for (const r of rows) {
      const ref = recordRefOf(r);
      if (ref) ids[ref.kind].add(ref.id);
      if (r.enquiryId !== null) enquiryIds.add(r.enquiryId);
    }
    const [travellers, interactions, notes, taskRows] = await Promise.all([
      ids.traveller.size === 0
        ? []
        : this.prisma.traveller.findMany({
            where: { organizationId, customerId, id: { in: [...ids.traveller] } },
            select: { id: true, name: true },
          }),
      ids.interaction.size === 0
        ? []
        : this.prisma.interaction.findMany({
            where: { organizationId, customerId, id: { in: [...ids.interaction] } },
            select: { id: true, summary: true },
          }),
      ids.note.size === 0
        ? []
        : this.prisma.note.findMany({
            where: { organizationId, customerId, id: { in: [...ids.note] } },
            select: {
              id: true,
              body: true,
              visibility: true,
              authorId: true,
              updatedAt: true,
              enquiryId: true,
            },
          }),
      ids.task.size === 0
        ? []
        : this.prisma.task.findMany({
            where: { organizationId, customerId, id: { in: [...ids.task] } },
            select: {
              id: true,
              title: true,
              dueAt: true,
              outcome: true,
              cancelReason: true,
              isPrivate: true,
              createdById: true,
              assigneeId: true,
              enquiryId: true,
              assignee: { select: { id: true, name: true } },
            },
          }),
    ]);
    const enquiries = await this.enquiries.visibleIds(p, "enquiries.view", [...enquiryIds]);
    const taskVisible = await this.tasks.visibleIds(
      p,
      "followups.view",
      taskRows.map((t) => t.id),
    );
    return {
      travellers: new Map(travellers.map((t) => [t.id, { name: t.name }])),
      interactions: new Map(interactions.map((i) => [i.id, { summary: i.summary }])),
      notes: new Map(
        notes.map((n) => [
          n.id,
          {
            body: n.body,
            visibility: n.visibility,
            authorId: n.authorId,
            updatedAt: n.updatedAt,
            enquiryId: n.enquiryId,
          },
        ]),
      ),
      enquiries,
      tasks: new Map(
        taskRows.map((t) => [
          t.id,
          {
            title: t.title,
            dueAt: t.dueAt,
            outcome: t.outcome,
            cancelReason: t.cancelReason,
            isPrivate: t.isPrivate,
            createdById: t.createdById,
            assigneeId: t.assigneeId,
            assignee: { id: t.assignee.id, name: t.assignee.name },
            enquiryId: t.enquiryId,
            visible: taskVisible.has(t.id) && (t.enquiryId === null || enquiries.has(t.enquiryId)),
          },
        ]),
      ),
    };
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

/** The current task of a task event; a missing task is a server error, never a silent gap. */
function currentTask(current: CurrentRecords, taskId: string): TaskCurrent {
  const task = current.tasks.get(taskId);
  if (!task) throw new Error(`task ${taskId} not found`);
  return task;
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
    case "enquiry.owner_changed": {
      const d = STORED_PAYLOADS[t].parse(r.payload);
      return d.fromEmployeeId ? [d.fromEmployeeId, d.toEmployeeId] : [d.toEmployeeId];
    }
    case "task.reassigned": {
      const d = STORED_PAYLOADS[t].parse(r.payload);
      return [d.fromEmployeeId, d.toEmployeeId];
    }
    default:
      return [];
  }
}

/** Explicit per-type serializer: stored payload + current record → strict view. */
function toItem(
  r: EventRow,
  names: ReadonlyMap<string, string>,
  current: CurrentRecords,
): TimelineItem {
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
    case "customer.preferences_updated": {
      const d = STORED_PAYLOADS[t].parse(r.payload);
      return { ...envelope, type: t, data: { changedSections: [...d.changedSections] } };
    }
    case "traveller.added":
    case "traveller.updated":
    case "traveller.removed": {
      const d = STORED_PAYLOADS[t].parse(r.payload);
      const tr = current.travellers.get(d.travellerId);
      if (!tr) throw new Error(`traveller ${d.travellerId} not found`);
      return { ...envelope, type: t, data: { travellerId: d.travellerId, name: tr.name } };
    }
    case "interaction.logged": {
      const d = STORED_PAYLOADS[t].parse(r.payload);
      const i = current.interactions.get(d.interactionId);
      if (!i) throw new Error(`interaction ${d.interactionId} not found`);
      return {
        ...envelope,
        type: t,
        data: {
          interactionId: d.interactionId,
          channel: d.channel,
          direction: d.direction,
          summary: excerptOf(i.summary),
        },
      };
    }
    case "note.created":
    case "note.updated": {
      const d = STORED_PAYLOADS[t].parse(r.payload);
      const n = current.notes.get(d.noteId);
      if (!n) throw new Error(`note ${d.noteId} not found`);
      return {
        ...envelope,
        type: t,
        data: { noteId: d.noteId, visibility: n.visibility, excerpt: excerptOf(n.body) },
      };
    }
    case "enquiry.created": {
      const d = STORED_PAYLOADS[t].parse(r.payload);
      return { ...envelope, type: t, data: { enquiryId: d.enquiryId, status: d.status } };
    }
    case "enquiry.updated": {
      const d = STORED_PAYLOADS[t].parse(r.payload);
      return {
        ...envelope,
        type: t,
        data: { enquiryId: d.enquiryId, changedFields: [...d.changedFields] },
      };
    }
    case "enquiry.status_changed": {
      const d = STORED_PAYLOADS[t].parse(r.payload);
      return {
        ...envelope,
        type: t,
        data: { enquiryId: d.enquiryId, from: d.from, to: d.to, reason: d.lostReason },
      };
    }
    case "enquiry.owner_changed": {
      const d = STORED_PAYLOADS[t].parse(r.payload);
      return {
        ...envelope,
        type: t,
        data: {
          enquiryId: d.enquiryId,
          from: d.fromEmployeeId ? ref(d.fromEmployeeId) : null,
          to: ref(d.toEmployeeId),
        },
      };
    }
    case "task.created": {
      const d = STORED_PAYLOADS[t].parse(r.payload);
      const task = currentTask(current, d.taskId);
      return {
        ...envelope,
        type: t,
        data: {
          taskId: d.taskId,
          title: task.title,
          dueAt: task.dueAt?.toISOString() ?? null,
          assignee: { employeeId: task.assignee.id, name: task.assignee.name },
        },
      };
    }
    case "task.updated": {
      const d = STORED_PAYLOADS[t].parse(r.payload);
      currentTask(current, d.taskId);
      return {
        ...envelope,
        type: t,
        data: { taskId: d.taskId, changedFields: [...d.changedFields] },
      };
    }
    case "task.completed": {
      const d = STORED_PAYLOADS[t].parse(r.payload);
      const task = currentTask(current, d.taskId);
      return {
        ...envelope,
        type: t,
        data: {
          taskId: d.taskId,
          outcome: task.outcome === null ? null : capText(task.outcome, TIMELINE_LONG_TEXT_MAX),
        },
      };
    }
    case "task.cancelled": {
      const d = STORED_PAYLOADS[t].parse(r.payload);
      const task = currentTask(current, d.taskId);
      if (task.cancelReason === null) throw new Error(`task ${d.taskId} has no cancel reason`);
      return {
        ...envelope,
        type: t,
        data: { taskId: d.taskId, reason: capText(task.cancelReason, TIMELINE_LONG_TEXT_MAX) },
      };
    }
    case "task.reassigned": {
      const d = STORED_PAYLOADS[t].parse(r.payload);
      currentTask(current, d.taskId);
      return {
        ...envelope,
        type: t,
        data: {
          taskId: d.taskId,
          from: ref(d.fromEmployeeId),
          to: ref(d.toEmployeeId),
        },
      };
    }
  }
  // Unreachable: rows of other types are filtered out in SQL and by accessOf.
  throw new Error(`no serializer for ${String(r.eventType)}`);
}
