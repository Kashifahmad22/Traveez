import { describe, expect, it } from "vitest";
import { SENSITIVE_PERMISSIONS, type Module, type SensitivePermission } from "./permissions.js";
import {
  EVENT_SENSITIVITIES,
  TIMELINE_EVENT_REGISTRY,
  TIMELINE_EVENT_TYPES,
  TIMELINE_MODULES,
  canSeeTimelineEvent,
  compareTimelineKeys,
  decodeTimelineCursor,
  encodeTimelineCursor,
  isAfterCursor,
  timelineAccessFor,
  timelineItemSchema,
  timelineQuerySchema,
  timelineResultSchema,
  type TimelineEventAccess,
  type TimelineEventType,
  type TimelineKey,
  type TimelineViewer,
} from "./timeline.js";

const ID = "0190c6a5-7d43-7b51-9f39-0a5b8c6d1e01";
const ID2 = "0190c6a5-7d43-7b51-9f39-0a5b8c6d1e02";
const EMP = "0190c6a5-7d43-7b51-9f39-0a5b8c6d1e10";
const AUTHOR = "0190c6a5-7d43-7b51-9f39-0a5b8c6d1e11";
const ASSIGNEE = "0190c6a5-7d43-7b51-9f39-0a5b8c6d1e12";
const ref = (employeeId: string, name = "Asha") => ({ employeeId, name });

/** One valid `data` payload per event type. A new type without a sample fails the suite. */
const SAMPLES: Record<TimelineEventType, unknown> = {
  "customer.created": { displayName: "Ravi Kumar", type: "INDIVIDUAL" },
  "customer.updated": { changedFields: ["displayName", "phones"] },
  "customer.archived": {},
  "customer.restored": {},
  "customer.owner_changed": { from: ref(EMP), to: ref(ASSIGNEE, "Bina") },
  "customer.access_requested": { requestId: ID2, requester: ref(EMP) },
  "customer.access_approved": { requestId: ID2, requester: ref(EMP) },
  "customer.access_rejected": { requestId: ID2, requester: ref(EMP) },
  "customer.access_cancelled": { requestId: ID2, requester: ref(EMP) },
  "customer.preferences_updated": { changedSections: ["meals", "rooms"] },
  "traveller.added": { travellerId: ID2, name: "Meera Kumar" },
  "traveller.updated": { travellerId: ID2, name: "Meera Kumar" },
  "traveller.removed": { travellerId: ID2, name: "Meera Kumar" },
  "interaction.logged": {
    interactionId: ID2,
    channel: "WHATSAPP",
    direction: "INBOUND",
    summary: "Asked about Goa in May",
  },
  "note.created": { noteId: ID2, visibility: "RECORD", excerpt: "Prefers sea-facing rooms" },
  "note.updated": { noteId: ID2, visibility: "PRIVATE", excerpt: "Call after 6 pm" },
  "enquiry.created": { enquiryId: ID2, status: "NEW" },
  "enquiry.updated": { enquiryId: ID2, changedFields: ["travelStart", "adults"] },
  "enquiry.status_changed": { enquiryId: ID2, from: "NEW", to: "LOST", reason: "Booked elsewhere" },
  "enquiry.owner_changed": { enquiryId: ID2, from: null, to: ref(ASSIGNEE, "Bina") },
  "task.created": {
    taskId: ID2,
    title: "Call back about dates",
    dueAt: "2026-12-07T05:30:00.000Z",
    assignee: ref(ASSIGNEE, "Bina"),
  },
  "task.updated": { taskId: ID2, changedFields: ["dueAt"] },
  "task.completed": { taskId: ID2, outcome: "Customer confirmed dates" },
  "task.cancelled": { taskId: ID2, reason: "Customer booked elsewhere" },
  "task.reassigned": { taskId: ID2, from: ref(EMP), to: ref(ASSIGNEE, "Bina") },
};

const item = (type: TimelineEventType, over: Record<string, unknown> = {}) => ({
  id: ID,
  type,
  occurredAt: "2026-12-06T10:00:00.000Z",
  actor: ref(EMP),
  enquiryId: null,
  data: SAMPLES[type],
  ...over,
});

/** Every object key a schema can emit, recursively (unions, arrays, nullables, discriminators). */
function shapeKeys(schema: unknown, out: string[] = []): string[] {
  const def = (schema as { def?: Record<string, unknown> }).def ?? {};
  const shape = (def as { shape?: Record<string, unknown> }).shape;
  if (shape) {
    for (const [k, v] of Object.entries(shape)) {
      out.push(k);
      shapeKeys(v, out);
    }
  }
  for (const key of ["element", "innerType", "in", "out"]) {
    const inner = (def as Record<string, unknown>)[key];
    if (inner) shapeKeys(inner, out);
  }
  const options = (def as { options?: unknown[] }).options;
  if (options) for (const o of options) shapeKeys(o, out);
  return out;
}

const FORBIDDEN_KEY =
  /cost|rate|margin|profit|payment|refund|amount|paise|price|commission|markup|invoice|supplier|phone|passport|pan|dob|birth|gstin|email/i;

describe("timeline event registry (Phase 2, D-068)", () => {
  it("lists exactly the Phase 2 event types and every one has a registry entry", () => {
    expect([...TIMELINE_EVENT_TYPES].sort()).toEqual(Object.keys(SAMPLES).sort());
    expect(Object.keys(TIMELINE_EVENT_REGISTRY).sort()).toEqual([...TIMELINE_EVENT_TYPES].sort());
  });

  it("has no payment, refund or supplier-cost type", () => {
    for (const t of TIMELINE_EVENT_TYPES) {
      expect(t).not.toMatch(/payment|refund|cost|supplier|invoice|receipt|margin/i);
    }
  });

  it("marks every Phase 2 type NORMAL; FINANCIAL and COST exist only as levels", () => {
    expect(EVENT_SENSITIVITIES).toEqual(["NORMAL", "FINANCIAL", "COST"]);
    for (const t of TIMELINE_EVENT_TYPES)
      expect(TIMELINE_EVENT_REGISTRY[t].sensitivity).toBe("NORMAL");
  });

  it("maps each family to its view module", () => {
    const moduleOf = (t: TimelineEventType) => TIMELINE_EVENT_REGISTRY[t].module;
    for (const t of TIMELINE_EVENT_TYPES) {
      const family = t.split(".")[0];
      const expected: Module =
        family === "interaction" || family === "note"
          ? "crm"
          : family === "enquiry"
            ? "enquiries"
            : family === "task"
              ? "followups"
              : "customers";
      expect(moduleOf(t), t).toBe(expected);
    }
    expect(TIMELINE_MODULES).toEqual(["customers", "crm", "enquiries", "followups"]);
  });

  it("marks only note and task events as able to be private", () => {
    const privatable = TIMELINE_EVENT_TYPES.filter((t) => TIMELINE_EVENT_REGISTRY[t].privatable);
    expect(privatable.sort()).toEqual(
      [
        "note.created",
        "note.updated",
        "task.created",
        "task.updated",
        "task.completed",
        "task.cancelled",
        "task.reassigned",
      ].sort(),
    );
  });

  it("names the producing task and entity for every type", () => {
    for (const t of TIMELINE_EVENT_TYPES) {
      const e = TIMELINE_EVENT_REGISTRY[t];
      expect(["CRM-2-BE", "CRM-3-BE", "CRM-4-BE", "CRM-5-BE"]).toContain(e.producer);
      expect([
        "CUSTOMER",
        "ACCESS_REQUEST",
        "TRAVELLER",
        "INTERACTION",
        "NOTE",
        "ENQUIRY",
        "TASK",
      ]).toContain(e.entity);
    }
    expect(Object.isFrozen(TIMELINE_EVENT_REGISTRY)).toBe(true);
  });
});

describe("shared visibility policy", () => {
  const viewer = (over: Partial<TimelineViewer> = {}): TimelineViewer => ({
    employeeId: EMP,
    isOwner: false,
    viewModules: new Set<Module>(["customers"]),
    sensitive: new Set<SensitivePermission>(),
    ...over,
  });
  // Synthetic fixtures: no Phase 2 type is FINANCIAL or COST, so the policy is tested on access facts.
  const access = (over: Partial<TimelineEventAccess> = {}): TimelineEventAccess => ({
    sensitivity: "NORMAL",
    module: "customers",
    relatedVisible: true,
    privateTo: null,
    ...over,
  });
  const allSensitive = new Set<SensitivePermission>(SENSITIVE_PERMISSIONS);

  it("requires customers.view for every event", () => {
    expect(canSeeTimelineEvent(viewer(), access())).toBe(true);
    expect(
      canSeeTimelineEvent(viewer({ viewModules: new Set(["crm", "enquiries"]) }), access()),
    ).toBe(false);
    expect(
      canSeeTimelineEvent(viewer({ viewModules: new Set(["crm"]) }), access({ module: "crm" })),
    ).toBe(false);
  });

  it("requires the event module's view for crm, enquiry and task events", () => {
    for (const m of ["crm", "enquiries", "followups"] as const) {
      expect(canSeeTimelineEvent(viewer(), access({ module: m })), m).toBe(false);
      expect(
        canSeeTimelineEvent(
          viewer({ viewModules: new Set(["customers", m]) }),
          access({ module: m }),
        ),
      ).toBe(true);
    }
  });

  it("FINANCIAL needs sensitive.customer_payments (synthetic fixture)", () => {
    const fin = access({ sensitivity: "FINANCIAL" });
    expect(canSeeTimelineEvent(viewer(), fin)).toBe(false);
    const others = new Set(
      SENSITIVE_PERMISSIONS.filter((k) => k !== "sensitive.customer_payments"),
    );
    expect(canSeeTimelineEvent(viewer({ sensitive: others }), fin)).toBe(false);
    expect(
      canSeeTimelineEvent(viewer({ sensitive: new Set(["sensitive.customer_payments"]) }), fin),
    ).toBe(true);
    expect(canSeeTimelineEvent(viewer({ isOwner: true, viewModules: new Set() }), fin)).toBe(true);
  });

  it("COST is never visible in Phase 2, not even to the owner with every key (synthetic fixture)", () => {
    const cost = access({ sensitivity: "COST" });
    expect(canSeeTimelineEvent(viewer({ sensitive: allSensitive }), cost)).toBe(false);
    expect(canSeeTimelineEvent(viewer({ isOwner: true, sensitive: allSensitive }), cost)).toBe(
      false,
    );
  });

  it("private events: the listed audience and the organisation owner only", () => {
    const crmViewer = (employeeId: string, isOwner = false) =>
      viewer({ employeeId, isOwner, viewModules: new Set(["customers", "crm", "followups"]) });
    const note = access({ module: "crm", privateTo: [AUTHOR] });
    expect(canSeeTimelineEvent(crmViewer(AUTHOR), note)).toBe(true);
    expect(canSeeTimelineEvent(crmViewer(EMP), note)).toBe(false);
    expect(canSeeTimelineEvent(crmViewer(EMP, true), note)).toBe(true);
    const task = access({ module: "followups", privateTo: [AUTHOR, ASSIGNEE] });
    expect(canSeeTimelineEvent(crmViewer(ASSIGNEE), task)).toBe(true);
    expect(canSeeTimelineEvent(crmViewer(EMP), task)).toBe(false);
    // Being the author does not bypass the module rule.
    expect(canSeeTimelineEvent(viewer({ employeeId: AUTHOR }), note)).toBe(false);
  });

  it("an empty private audience is visible to the owner only", () => {
    const ev = access({ module: "crm", privateTo: [] });
    expect(canSeeTimelineEvent(viewer({ viewModules: new Set(["customers", "crm"]) }), ev)).toBe(
      false,
    );
    expect(canSeeTimelineEvent(viewer({ isOwner: true }), ev)).toBe(true);
  });

  it("hides events whose related record is out of the viewer's scope, even for its author", () => {
    const ev = access({ module: "enquiries", relatedVisible: false });
    expect(
      canSeeTimelineEvent(viewer({ viewModules: new Set(["customers", "enquiries"]) }), ev),
    ).toBe(false);
  });

  it("regression (CRM-2-BE audit): the owner sees FINANCIAL without an explicit customer_payments row, never COST", () => {
    // The organisation owner implicitly holds every sensitive key (EMPLOYEE_ACCESS §1 "full
    // visibility of every record and field"; access-core hasSensitive). D-068 carves the owner out
    // for COST only.
    const owner = viewer({ isOwner: true, sensitive: new Set() });
    expect(owner.sensitive.has("sensitive.customer_payments")).toBe(false);
    expect(canSeeTimelineEvent(owner, access({ sensitivity: "FINANCIAL" }))).toBe(true);
    expect(canSeeTimelineEvent(owner, access({ sensitivity: "COST" }))).toBe(false);
    // A non-owner with the same (empty) sensitive set is refused.
    expect(canSeeTimelineEvent(viewer(), access({ sensitivity: "FINANCIAL" }))).toBe(false);
  });

  it("the owner sees every non-COST event in scope", () => {
    const owner = viewer({ isOwner: true, viewModules: new Set() });
    for (const m of TIMELINE_MODULES)
      expect(canSeeTimelineEvent(owner, access({ module: m }))).toBe(true);
  });

  it("timelineAccessFor merges the registry entry with the API-computed facts", () => {
    expect(
      timelineAccessFor("note.updated", { relatedVisible: true, privateTo: [AUTHOR] }),
    ).toEqual({
      sensitivity: "NORMAL",
      module: "crm",
      relatedVisible: true,
      privateTo: [AUTHOR],
    });
  });

  it("timelineAccessFor refuses a private audience on a type that cannot be private", () => {
    expect(() =>
      timelineAccessFor("customer.updated", { relatedVisible: true, privateTo: [AUTHOR] }),
    ).toThrow();
  });
});

describe("timeline item views", () => {
  it("accepts a valid item for every event type", () => {
    for (const t of TIMELINE_EVENT_TYPES) {
      const r = timelineItemSchema.safeParse(item(t));
      expect(r.success, `${t}: ${JSON.stringify(r.error?.issues)}`).toBe(true);
    }
  });

  it("rejects unknown keys in every per-type view and in the envelope", () => {
    for (const t of TIMELINE_EVENT_TYPES) {
      const data = { ...(SAMPLES[t] as object), costPaise: "100" };
      expect(timelineItemSchema.safeParse(item(t, { data })).success, t).toBe(false);
    }
    expect(
      timelineItemSchema.safeParse({ ...item("customer.archived"), sensitivity: "NORMAL" }).success,
    ).toBe(false);
    expect(
      timelineItemSchema.safeParse({ ...item("customer.archived"), payload: {} }).success,
    ).toBe(false);
  });

  it("rejects a data payload that belongs to another type", () => {
    expect(
      timelineItemSchema.safeParse(item("note.created", { data: SAMPLES["task.completed"] }))
        .success,
    ).toBe(false);
    expect(
      timelineItemSchema.safeParse(item("customer.archived", { type: "payment.received" })).success,
    ).toBe(false);
  });

  it("allows a system actor (null) and an enquiry link", () => {
    expect(
      timelineItemSchema.safeParse(item("enquiry.created", { actor: null, enquiryId: ID2 }))
        .success,
    ).toBe(true);
  });

  it("caps free text: excerpts and summaries at 200, reasons and outcomes at 500", () => {
    const long = "x".repeat(201);
    expect(
      timelineItemSchema.safeParse(
        item("note.created", { data: { ...(SAMPLES["note.created"] as object), excerpt: long } }),
      ).success,
    ).toBe(false);
    expect(
      timelineItemSchema.safeParse(
        item("enquiry.status_changed", {
          data: { ...(SAMPLES["enquiry.status_changed"] as object), reason: "y".repeat(501) },
        }),
      ).success,
    ).toBe(false);
  });

  it("restricts customer.updated changedFields to named, non-value fields", () => {
    expect(
      timelineItemSchema.safeParse(
        item("customer.updated", { data: { changedFields: ["+919999999999"] } }),
      ).success,
    ).toBe(false);
    expect(
      timelineItemSchema.safeParse(item("customer.updated", { data: { changedFields: [] } }))
        .success,
    ).toBe(false);
  });

  it("no view or envelope carries a cost, payment, contact or identity-document key", () => {
    const keys = shapeKeys(timelineItemSchema);
    expect(keys.length).toBeGreaterThan(40);
    expect(keys.filter((k) => FORBIDDEN_KEY.test(k))).toEqual([]);
  });
});

describe("timeline query and cursor", () => {
  const key = (occurredAt: string, id: string): TimelineKey => ({ occurredAt, id });

  it("accepts cursor and limit only; limit default 25, max 100", () => {
    expect(timelineQuerySchema.parse({})).toEqual({ limit: 25 });
    expect(timelineQuerySchema.safeParse({ limit: "101" }).success).toBe(false);
    expect(timelineQuerySchema.safeParse({ type: "note.created" }).success).toBe(false);
  });

  it("the query rejects a cursor this API did not issue (400 on `cursor`, not left to the API)", () => {
    const good = encodeTimelineCursor(key("2026-12-06T10:00:00.123Z", ID));
    expect(timelineQuerySchema.safeParse({ cursor: good }).success).toBe(true);
    for (const bad of ["abc", good + "A", "t1_zzzzzzzzzzzz_" + "0".repeat(32)]) {
      const r = timelineQuerySchema.safeParse({ cursor: bad });
      expect(r.success, bad).toBe(false);
      expect(r.error?.issues[0]?.path).toEqual(["cursor"]);
    }
  });

  it("result is { items, nextCursor } and strict", () => {
    expect(
      timelineResultSchema.safeParse({ items: [item("customer.created")], nextCursor: null })
        .success,
    ).toBe(true);
    expect(timelineResultSchema.safeParse({ items: [], nextCursor: null, total: 0 }).success).toBe(
      false,
    );
  });

  it("encodes an opaque cursor that round-trips", () => {
    const k = key("2026-12-06T10:00:00.123Z", ID);
    const c = encodeTimelineCursor(k);
    expect(c).not.toContain(ID);
    expect(c.length).toBeLessThanOrEqual(512);
    expect(timelineQuerySchema.safeParse({ cursor: c }).success).toBe(true);
    expect(decodeTimelineCursor(c)).toEqual(k);
  });

  it("decodes garbage and tampered cursors to null", () => {
    const good = encodeTimelineCursor(key("2026-12-06T10:00:00.123Z", ID));
    for (const bad of ["", "abc", good.slice(0, -2), good + "A", "x".repeat(600)]) {
      expect(decodeTimelineCursor(bad), bad).toBeNull();
    }
  });

  it("refuses to encode a malformed key (a server bug, never a client cursor)", () => {
    expect(() => encodeTimelineCursor(key("2026-13-45T10:00:00.000Z", ID))).toThrow();
    expect(() => encodeTimelineCursor(key("2026-12-06T10:00:00.000Z", "not-a-uuid"))).toThrow();
  });

  it("orders by occurredAt desc, then id desc", () => {
    const a = key("2026-12-06T10:00:00.000Z", ID);
    const b = key("2026-12-06T10:00:00.000Z", ID2);
    const c = key("2026-12-06T09:59:59.999Z", ID2);
    expect([a, c, b].sort(compareTimelineKeys)).toEqual([b, a, c]);
    expect(isAfterCursor(a, b)).toBe(true);
    expect(isAfterCursor(b, a)).toBe(false);
    expect(isAfterCursor(a, a)).toBe(false);
  });

  it("paging neither duplicates nor skips when newer events are inserted between pages", () => {
    const uuid = (n: number) => `0190c6a5-7d43-7b51-9f39-${n.toString(16).padStart(12, "0")}`;
    // 30 events, several sharing a millisecond.
    let store: TimelineKey[] = Array.from({ length: 30 }, (_, i) =>
      key(new Date(Date.UTC(2026, 11, 6, 10, 0, Math.floor(i / 3))).toISOString(), uuid(i + 1)),
    );
    const original = [...store].sort(compareTimelineKeys);
    const page = (cursor: string | null, limit: number) => {
      const after = cursor ? decodeTimelineCursor(cursor) : null;
      const rows = [...store]
        .sort(compareTimelineKeys)
        .filter((k) => !after || isAfterCursor(k, after));
      const items = rows.slice(0, limit);
      const last = items.at(-1);
      return { items, next: rows.length > limit && last ? encodeTimelineCursor(last) : null };
    };
    const seen: TimelineKey[] = [];
    let cursor: string | null = null;
    let n = 100;
    do {
      const p = page(cursor, 7);
      seen.push(...p.items);
      cursor = p.next;
      // Concurrent inserts land at the head (newer occurredAt).
      store = [
        ...store,
        key(new Date(Date.UTC(2026, 11, 6, 11, 0, n % 60)).toISOString(), uuid(n++)),
      ];
    } while (cursor);
    expect(seen).toEqual(original);
  });
});
