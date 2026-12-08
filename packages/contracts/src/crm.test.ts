import { describe, expect, it } from "vitest";
import {
  CRM_ACTIVITY_PAYLOADS,
  CRM_BUSINESS_RULE_CODES,
  CRM_VALIDATION_CODES,
  MAX_TRAVELLERS_PER_CUSTOMER,
  CRM_ROUTES,
  PREFERENCE_SECTIONS,
  createInteractionRequestSchema,
  createNoteRequestSchema,
  createTravellerRequestSchema,
  customerPreferencesSchema,
  interactionListQuerySchema,
  interactionListResultSchema,
  interactionSchema,
  noteListResultSchema,
  noteSchema,
  putCustomerPreferencesRequestSchema,
  travellerListResultSchema,
  travellerSchema,
  updateNoteRequestSchema,
  updateTravellerRequestSchema,
} from "./crm.js";
import { PERMISSION_KEYS } from "./permissions.js";
import { TIMELINE_EVENT_REGISTRY, type TimelineEventType } from "./timeline.js";

const ID = "0190c6a5-7d43-7b51-9f39-0a5b8c6d1e01";
const EMP = "0190c6a5-7d43-7b51-9f39-0a5b8c6d1e10";
const ref = { employeeId: EMP, name: "Asha Rao" };
const AT = "2026-12-06T10:00:00.000Z";

/** Every object key a schema can emit, recursively. */
function shapeKeys(schema: unknown, out: string[] = []): string[] {
  const def = (schema as { def?: Record<string, unknown> }).def ?? {};
  const shape = (def as { shape?: Record<string, unknown> }).shape;
  if (shape) {
    for (const [k, v] of Object.entries(shape)) {
      out.push(k);
      shapeKeys(v, out);
    }
  }
  for (const key of ["element", "innerType", "in", "out", "schema"]) {
    const inner = (def as Record<string, unknown>)[key];
    if (inner) shapeKeys(inner, out);
  }
  const options = (def as { options?: unknown[] }).options;
  if (options) for (const o of options) shapeKeys(o, out);
  return out;
}

/** Leaf kinds of a stored payload: only uuid, enum and arrays of enums are allowed. */
function leafKinds(schema: unknown): string[] {
  const def = (schema as { def: Record<string, unknown> }).def;
  const type = def.type as string;
  if (type === "object") {
    return Object.values(def.shape as Record<string, unknown>).flatMap(leafKinds);
  }
  if (type === "array") return leafKinds(def.element).map((k) => `array<${k}>`);
  if (type === "string") return [`string:${String(def.format ?? "free")}`];
  return [type];
}

const traveller = {
  id: ID,
  customerId: ID,
  name: "Meera Rao",
  relation: "SPOUSE",
  dob: "1990-04-12",
  gender: null,
  nationality: null,
  archived: false,
  version: 1,
  createdAt: AT,
  updatedAt: AT,
  allowedActions: ["edit", "archive"],
};
const note = {
  id: ID,
  customerId: ID,
  body: "Prefers morning calls",
  visibility: "PRIVATE",
  author: ref,
  version: 1,
  createdAt: AT,
  updatedAt: AT,
  allowedActions: ["edit"],
};
const interaction = {
  id: ID,
  customerId: ID,
  channel: "WHATSAPP",
  direction: "INBOUND",
  summary: "Asked about Kerala in May",
  occurredAt: AT,
  employee: ref,
  createdAt: AT,
};

describe("travellers (D-070 (2))", () => {
  it("needs only a name and relation; gender, nationality and date of birth are optional", () => {
    expect(createTravellerRequestSchema.parse({ name: " Meera ", relation: "SPOUSE" })).toEqual({
      name: "Meera",
      relation: "SPOUSE",
    });
    expect(
      createTravellerRequestSchema.safeParse({
        name: "Kabir",
        relation: "CHILD",
        dob: "2019-02-01",
        gender: "MALE",
        nationality: "IN",
      }).success,
    ).toBe(true);
    expect(createTravellerRequestSchema.safeParse({ name: "", relation: "SELF" }).success).toBe(
      false,
    );
  });

  it("rejects a date of birth in the future and a malformed nationality", () => {
    expect(
      createTravellerRequestSchema.safeParse({ name: "A", relation: "CHILD", dob: "2999-01-01" })
        .success,
    ).toBe(false);
    expect(
      createTravellerRequestSchema.safeParse({ name: "A", relation: "SELF", nationality: "in" })
        .success,
    ).toBe(false);
  });

  it("update needs expectedVersion and at least one field; null clears optional fields", () => {
    expect(updateTravellerRequestSchema.safeParse({ expectedVersion: 1 }).success).toBe(false);
    expect(
      updateTravellerRequestSchema.safeParse({ expectedVersion: 1, dob: null, gender: null })
        .success,
    ).toBe(true);
    expect(updateTravellerRequestSchema.safeParse({ expectedVersion: 1, name: null }).success).toBe(
      false,
    );
  });

  it("view and list are strict and carry no passport or identity-document field", () => {
    expect(travellerListResultSchema.safeParse({ items: [traveller] }).success).toBe(true);
    expect(travellerSchema.safeParse({ ...traveller, passportLast4: "1234" }).success).toBe(false);
    expect(
      createTravellerRequestSchema.safeParse({ name: "A", relation: "SELF", passportNo: "X1" })
        .success,
    ).toBe(false);
    const keys = [
      ...shapeKeys(travellerSchema),
      ...shapeKeys(createTravellerRequestSchema),
      ...shapeKeys(updateTravellerRequestSchema),
    ];
    expect(keys.filter((k) => /passport|pan|aadhaar|visa|document/i.test(k))).toEqual([]);
  });
});

describe("customer preferences (D-070 (5))", () => {
  const empty = {
    hotelCategory: null,
    roomPreference: null,
    mealPlan: null,
    dietary: [],
    dietaryNotes: null,
    transport: null,
    interests: [],
    remarks: null,
  };

  it("every field is optional; PUT replaces the whole set and needs expectedVersion (0 = none yet)", () => {
    expect(putCustomerPreferencesRequestSchema.parse({ expectedVersion: 0 })).toEqual({
      expectedVersion: 0,
      ...empty,
    });
    expect(
      putCustomerPreferencesRequestSchema.safeParse({
        expectedVersion: 2,
        hotelCategory: "FOUR_STAR",
        roomPreference: "TWIN",
        mealPlan: "MAP",
        dietary: ["JAIN"],
        dietaryNotes: "No onion or garlic",
        transport: "TEMPO_TRAVELLER",
        interests: ["backwaters", "ayurveda"],
        remarks: "Ground-floor room for a parent",
      }).success,
    ).toBe(true);
    expect(putCustomerPreferencesRequestSchema.safeParse({}).success).toBe(false);
    expect(
      putCustomerPreferencesRequestSchema.safeParse({
        expectedVersion: 0,
        dietary: ["JAIN", "JAIN"],
      }).success,
    ).toBe(false);
  });

  it("holds no budget, destination, dates or other enquiry requirement", () => {
    const keys = [
      ...shapeKeys(customerPreferencesSchema),
      ...shapeKeys(putCustomerPreferencesRequestSchema),
    ];
    expect(
      keys.filter((k) =>
        /budget|paise|amount|price|destination|date|from|to$|nights|pax|adults|children/i.test(k),
      ),
    ).toEqual(["updatedAt", "updatedBy"]); // audit fields of the view, not trip data
    expect(
      putCustomerPreferencesRequestSchema.safeParse({ expectedVersion: 0, budgetPaise: "100" })
        .success,
    ).toBe(false);
  });

  it("view: version 0 and no updater when nothing has been saved", () => {
    expect(
      customerPreferencesSchema.safeParse({
        customerId: ID,
        ...empty,
        version: 0,
        updatedAt: null,
        updatedBy: null,
      }).success,
    ).toBe(true);
  });

  it("section names are exactly the preference fields", () => {
    expect([...PREFERENCE_SECTIONS].sort()).toEqual(Object.keys(empty).sort());
  });
});

describe("interactions (D-070 (4))", () => {
  it("create takes channel, direction, summary and when it happened; not in the future", () => {
    const ok = {
      channel: "CALL",
      direction: "OUTBOUND",
      summary: "Shared options",
      occurredAt: AT,
    };
    expect(createInteractionRequestSchema.safeParse(ok).success).toBe(true);
    expect(
      createInteractionRequestSchema.safeParse({ ...ok, occurredAt: "2999-01-01T00:00:00.000Z" })
        .success,
    ).toBe(false);
    expect(createInteractionRequestSchema.safeParse({ ...ok, summary: " " }).success).toBe(false);
    expect(createInteractionRequestSchema.safeParse({ ...ok, employeeId: EMP }).success).toBe(
      false,
    );
  });

  it("is immutable: the contract has no update request or edit action", async () => {
    const mod = await import("./crm.js");
    expect(Object.keys(mod).filter((k) => /updateInteraction|editInteraction/i.test(k))).toEqual(
      [],
    );
    expect(shapeKeys(interactionSchema)).not.toContain("allowedActions");
    expect(CRM_ROUTES.filter((r) => r.path.includes("interactions") && r.method !== "GET")).toEqual(
      [{ method: "POST", path: "/customers/:id/interactions", permission: "crm.create" }],
    );
  });

  it("list is cursor-paged and strict", () => {
    expect(interactionListQuerySchema.parse({})).toEqual({ limit: 25 });
    expect(interactionListQuerySchema.safeParse({ cursor: "nope" }).success).toBe(false);
    expect(
      interactionListResultSchema.safeParse({ items: [interaction], nextCursor: null }).success,
    ).toBe(true);
    expect(interactionSchema.safeParse({ ...interaction, messageLogId: ID }).success).toBe(false);
  });
});

describe("notes (D-070 (3))", () => {
  it("create needs body and an explicit visibility", () => {
    expect(createNoteRequestSchema.safeParse({ body: "Hi", visibility: "RECORD" }).success).toBe(
      true,
    );
    expect(createNoteRequestSchema.safeParse({ body: "Hi" }).success).toBe(false);
    expect(createNoteRequestSchema.safeParse({ body: " ", visibility: "PRIVATE" }).success).toBe(
      false,
    );
  });

  it("update changes body and/or visibility only, with expectedVersion", () => {
    expect(updateNoteRequestSchema.safeParse({ expectedVersion: 1 }).success).toBe(false);
    expect(
      updateNoteRequestSchema.safeParse({ expectedVersion: 1, visibility: "PRIVATE" }).success,
    ).toBe(true);
    expect(
      updateNoteRequestSchema.safeParse({ expectedVersion: 1, authorId: EMP, body: "x" }).success,
    ).toBe(false);
  });

  it("has no delete route and no delete or archive action", () => {
    expect(CRM_ROUTES.filter((r) => r.path.includes("notes") && r.method === "DELETE")).toEqual([]);
    expect(noteSchema.safeParse({ ...note, allowedActions: ["delete"] }).success).toBe(false);
    expect(noteSchema.safeParse({ ...note, allowedActions: ["archive"] }).success).toBe(false);
  });

  it("view and list are strict; the list result has no count", () => {
    expect(noteListResultSchema.safeParse({ items: [note], nextCursor: null }).success).toBe(true);
    expect(
      noteListResultSchema.safeParse({ items: [note], nextCursor: null, total: 1 }).success,
    ).toBe(false);
    expect(noteSchema.safeParse({ ...note, authorId: EMP }).success).toBe(false);
  });
});

describe("stored ActivityEvent payloads (D-070 (1))", () => {
  const crm3Types = (Object.keys(TIMELINE_EVENT_REGISTRY) as TimelineEventType[]).filter(
    (t) => TIMELINE_EVENT_REGISTRY[t].producer === "CRM-3-BE",
  );

  it("cover exactly the CRM-3 event types", () => {
    expect(Object.keys(CRM_ACTIVITY_PAYLOADS).sort()).toEqual([...crm3Types].sort());
  });

  it("hold ids and fixed codes only, never free text", () => {
    for (const [type, schema] of Object.entries(CRM_ACTIVITY_PAYLOADS)) {
      const kinds = leafKinds(schema);
      expect(kinds.length, type).toBeGreaterThan(0);
      for (const k of kinds) expect(k, type).toMatch(/^(string:uuid|enum|array<enum>)$/);
    }
  });

  it("reject private note text, traveller names and interaction summaries", () => {
    expect(CRM_ACTIVITY_PAYLOADS["note.created"].safeParse({ noteId: ID }).success).toBe(true);
    expect(
      CRM_ACTIVITY_PAYLOADS["note.created"].safeParse({ noteId: ID, excerpt: "secret" }).success,
    ).toBe(false);
    expect(
      CRM_ACTIVITY_PAYLOADS["note.updated"].safeParse({ noteId: ID, visibility: "PRIVATE" })
        .success,
    ).toBe(false);
    expect(
      CRM_ACTIVITY_PAYLOADS["traveller.added"].safeParse({ travellerId: ID, name: "Meera" })
        .success,
    ).toBe(false);
    expect(
      CRM_ACTIVITY_PAYLOADS["interaction.logged"].safeParse({
        interactionId: ID,
        channel: "CALL",
        direction: "INBOUND",
        summary: "x",
      }).success,
    ).toBe(false);
    expect(
      CRM_ACTIVITY_PAYLOADS["customer.preferences_updated"].safeParse({
        changedSections: ["remarks"],
      }).success,
    ).toBe(true);
    expect(
      CRM_ACTIVITY_PAYLOADS["customer.preferences_updated"].safeParse({
        changedSections: ["somethingElse"],
      }).success,
    ).toBe(false);
  });
});

describe("routes (D-070 permission matrix)", () => {
  it("use existing permission keys only", () => {
    for (const r of CRM_ROUTES) expect(PERMISSION_KEYS).toContain(r.permission);
  });

  it("travellers and preferences sit under customers, interactions and notes under crm", () => {
    for (const r of CRM_ROUTES) {
      const crm = /interactions|notes/.test(r.path);
      expect(r.permission.startsWith(crm ? "crm." : "customers."), r.path).toBe(true);
    }
  });

  it("list each method and path once", () => {
    const ids = CRM_ROUTES.map((r) => `${r.method} ${r.path}`);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("CRM-3 limits and error codes (D-070 follow-up)", () => {
  it("caps active travellers per customer at 50", () => {
    expect(MAX_TRAVELLERS_PER_CUSTOMER).toBe(50);
  });

  it("lists the 422 business-rule codes, including the limit and archived-customer refusals", () => {
    expect([...CRM_BUSINESS_RULE_CODES].sort()).toEqual(
      [
        "already_archived",
        "customer_archived",
        "not_archived",
        "traveller_archived",
        "traveller_limit_reached",
      ].sort(),
    );
  });

  it("lists the 400 field codes the server adds beyond schema validation", () => {
    expect([...CRM_VALIDATION_CODES].sort()).toEqual(["in_future", "invalid_cursor"]);
  });
});
