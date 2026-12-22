import { describe, expect, it } from "vitest";
import { AUDIT_ACTIONS } from "./admin.js";
import { createItineraryRequestSchema, ITINERARY_FORBIDDEN_KEY } from "./itineraries.js";
import {
  createItineraryTemplateRequestSchema,
  ITINERARY_TEMPLATE_ROUTES,
  ITINERARY_TEMPLATES_BUSINESS_RULE_CODES,
  itineraryTemplateDetailSchema,
  itineraryTemplateListQuerySchema,
  replaceItineraryTemplateDaysRequestSchema,
  updateItineraryTemplateRequestSchema,
} from "./itinerary-templates.js";

const ID = "6f1c2a7e-8a43-4b1e-9d1f-1a2b3c4d5e6f";
const ID2 = "7a2d3b8f-9b54-4c2f-8e2a-2b3c4d5e6f70";

/** Every object key a zod schema can produce, at any depth. */
function shapeKeys(schema: unknown, out = new Set<string>()): Set<string> {
  const s = schema as { def?: Record<string, unknown>; shape?: Record<string, unknown> };
  const def = s?.def;
  if (!def) return out;
  if (s.shape)
    for (const [k, v] of Object.entries(s.shape)) {
      out.add(k);
      shapeKeys(v, out);
    }
  for (const key of ["innerType", "element", "in", "out"]) if (def[key]) shapeKeys(def[key], out);
  if (Array.isArray(def.options)) for (const o of def.options) shapeKeys(o, out);
  return out;
}

describe("ENG-3 template requests", () => {
  it("creates from an existing itinerary option with a trimmed name and unique tags", () => {
    const r = createItineraryTemplateRequestSchema.parse({
      name: "  Goa beach 4N  ",
      sourceItineraryId: ID,
      tags: ["Beach", "Family"],
    });
    expect(r).toEqual({ name: "Goa beach 4N", sourceItineraryId: ID, tags: ["Beach", "Family"] });
    expect(
      createItineraryTemplateRequestSchema.parse({ name: "X", sourceItineraryId: ID }).tags,
    ).toEqual([]);
    expect(
      createItineraryTemplateRequestSchema.safeParse({
        name: "X",
        sourceItineraryId: ID,
        tags: ["beach", "Beach"],
      }).success,
    ).toBe(false);
    expect(createItineraryTemplateRequestSchema.safeParse({ name: "X" }).success).toBe(false);
    expect(
      createItineraryTemplateRequestSchema.safeParse({
        name: "x".repeat(121),
        sourceItineraryId: ID,
      }).success,
    ).toBe(false);
    expect(
      createItineraryTemplateRequestSchema.safeParse({
        name: "X",
        sourceItineraryId: ID,
        tags: Array.from({ length: 11 }, (_, i) => `t${i}`),
      }).success,
    ).toBe(false);
  });

  it("updates need expectedVersion and at least one field; dates and travellers are refused", () => {
    expect(updateItineraryTemplateRequestSchema.safeParse({ expectedVersion: 1 }).success).toBe(
      false,
    );
    expect(
      updateItineraryTemplateRequestSchema.safeParse({ expectedVersion: 1, nights: 4 }).success,
    ).toBe(true);
    for (const extra of [{ travelStart: "2027-01-01" }, { adults: 2 }, { childAges: [5] }])
      expect(
        updateItineraryTemplateRequestSchema.safeParse({ expectedVersion: 1, name: "Y", ...extra })
          .success,
      ).toBe(false);
  });

  it("the day plan uses the itinerary day input", () => {
    const ok = replaceItineraryTemplateDaysRequestSchema.safeParse({
      expectedVersion: 2,
      days: [
        { title: "Arrive", items: [{ kind: "HOTEL_STAY", hotelId: ID, nights: 2, rooms: 1 }] },
        { title: "Beach", items: [{ kind: "ACTIVITY", title: "Calangute walk" }] },
      ],
    });
    expect(ok.success).toBe(true);
    expect(
      replaceItineraryTemplateDaysRequestSchema.safeParse({
        expectedVersion: 2,
        days: [{ title: "Arrive", date: "2027-01-01", items: [] }],
      }).success,
    ).toBe(false);
  });

  it("an itinerary can start from a template", () => {
    const base = { enquiryId: ID, title: "Option", destinations: ["Goa"], nights: 4, adults: 2 };
    expect(createItineraryRequestSchema.parse({ ...base, templateId: ID2 }).templateId).toBe(ID2);
    expect(createItineraryRequestSchema.parse(base).templateId).toBeUndefined();
  });

  it("the list query", () => {
    expect(itineraryTemplateListQuerySchema.parse({ q: " goa " })).toMatchObject({
      q: "goa",
      includeArchived: false,
    });
  });
});

describe("ENG-3 template views", () => {
  it("are cost-free and carry no dates, travellers or item ids", () => {
    const keys = shapeKeys(itineraryTemplateDetailSchema);
    expect(keys.size).toBeGreaterThan(15);
    expect([...keys].filter((k) => ITINERARY_FORBIDDEN_KEY.test(k))).toEqual([]);
    for (const k of [
      "travelStart",
      "travelEnd",
      "date",
      "adults",
      "childAges",
      "infants",
      "enquiryId",
    ])
      expect(keys.has(k), k).toBe(false);
    const day = {
      dayNo: 1,
      title: "Arrive",
      description: null,
      overnightCity: "Goa",
      items: [{ kind: "ACTIVITY", id: ID, title: "Walk", description: null }],
    };
    const detail = {
      id: ID,
      name: "Goa beach 4N",
      description: null,
      tags: [],
      destinations: ["Goa"],
      nights: 4,
      summary: null,
      inclusions: [],
      exclusions: [],
      dayCount: 1,
      createdBy: { employeeId: ID2, name: "Asha" },
      archived: false,
      version: 1,
      allowedActions: ["edit", "archive"],
      createdAt: "2026-12-22T10:00:00.000Z",
      updatedAt: "2026-12-22T10:00:00.000Z",
      days: [day],
    };
    expect(itineraryTemplateDetailSchema.safeParse(detail).success).toBe(false);
    const item = { kind: "ACTIVITY", title: "Walk", description: null };
    expect(
      itineraryTemplateDetailSchema.safeParse({ ...detail, days: [{ ...day, items: [item] }] })
        .success,
    ).toBe(true);
  });
});

describe("ENG-3 routes, codes and audit", () => {
  it("reads need itineraries.view; writes the matching itineraries keys", () => {
    const byKey = Object.fromEntries(
      ITINERARY_TEMPLATE_ROUTES.map((r) => [`${r.method} ${r.path}`, r.permission]),
    );
    expect(byKey).toEqual({
      "GET /itinerary-templates": "itineraries.view",
      "GET /itinerary-templates/:id": "itineraries.view",
      "POST /itinerary-templates": "itineraries.create",
      "PATCH /itinerary-templates/:id": "itineraries.edit",
      "PUT /itinerary-templates/:id/days": "itineraries.edit",
      "POST /itinerary-templates/:id/archive": "itineraries.delete",
      "POST /itinerary-templates/:id/restore": "itineraries.delete",
    });
  });

  it("declares its business rule codes and audit actions", () => {
    expect(ITINERARY_TEMPLATES_BUSINESS_RULE_CODES).toEqual(
      expect.arrayContaining([
        "duplicate_name",
        "record_archived",
        "already_archived",
        "not_archived",
        "contains_unavailable_items",
        "template_not_available",
      ]),
    );
    for (const a of [
      "ITINERARY_TEMPLATE_CREATED",
      "ITINERARY_TEMPLATE_UPDATED",
      "ITINERARY_TEMPLATE_ARCHIVED",
      "ITINERARY_TEMPLATE_RESTORED",
    ])
      expect(AUDIT_ACTIONS[a as keyof typeof AUDIT_ACTIONS], a).toEqual({
        category: "customers",
        module: "itineraries",
      });
  });
});
