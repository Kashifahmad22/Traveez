import { describe, expect, it } from "vitest";
import {
  ENQUIRY_ACTIVITY_PAYLOADS,
  ENQUIRY_ROUTES,
  ENQUIRY_STAGES,
  ENQUIRY_STATUSES,
  ENQUIRY_TRANSITIONS,
  canTransitionEnquiry,
  changeEnquiryStatusRequestSchema,
  createEnquiryRequestSchema,
  enquiryDetailSchema,
  enquiryListQuerySchema,
  enquirySummarySchema,
  updateEnquiryRequestSchema,
} from "./enquiries.js";
import { PERMISSION_KEYS } from "./permissions.js";
import { TIMELINE_EVENT_REGISTRY, type TimelineEventType } from "./timeline.js";

const ID = "0190c6a5-7d43-7b51-9f39-0a5b8c6d1e01";
const EMP = "0190c6a5-7d43-7b51-9f39-0a5b8c6d1e10";
const ref = { employeeId: EMP, name: "Asha Rao" };
const AT = "2026-12-08T10:00:00.000Z";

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

function leafKinds(schema: unknown): string[] {
  const def = (schema as { def: Record<string, unknown> }).def;
  const type = def.type as string;
  if (type === "object") {
    return Object.values(def.shape as Record<string, unknown>).flatMap(leafKinds);
  }
  if (type === "nullable") return leafKinds(def.innerType);
  if (type === "array") return leafKinds(def.element).map((k) => `array<${k}>`);
  if (type === "string") return [`string:${String(def.format ?? "free")}`];
  return [type];
}

const minimal = { customerId: ID, destinations: ["Kerala"], adults: 2 };

const detail = {
  id: ID,
  customer: { id: ID, displayName: "Ravi Kumar", phoneE164: "+919876543210" },
  status: "NEW",
  priority: "NORMAL",
  source: "WHATSAPP",
  tripType: "DOMESTIC",
  destinations: ["Munnar", "Alleppey"],
  startingCity: "Bengaluru",
  travelStart: "2027-01-10",
  travelEnd: "2027-01-15",
  flexibleDates: false,
  nights: 5,
  adults: 2,
  childAges: [7],
  infants: 0,
  requirements: "Ground-floor room for a parent",
  budgetPaise: "15000000",
  remarks: "Called twice",
  lostReason: null,
  owner: ref,
  departmentId: null,
  archived: false,
  createdBy: ref,
  createdAt: AT,
  updatedAt: AT,
  version: 1,
  allowedActions: ["edit", "change_status", "archive", "transfer_owner"],
};

describe("enquiry lifecycle (D-072)", () => {
  it("has exactly the seven MVP statuses", () => {
    expect([...ENQUIRY_STATUSES]).toEqual([
      "NEW",
      "CONTACTED",
      "QUALIFIED",
      "QUOTATION_IN_PROGRESS",
      "QUOTATION_SENT",
      "WON",
      "LOST",
    ]);
  });

  it("moves forward, allows LOST from any open status, reopens LOST and revises a sent quotation", () => {
    expect(canTransitionEnquiry("NEW", "CONTACTED")).toBe(true);
    expect(canTransitionEnquiry("NEW", "QUALIFIED")).toBe(true);
    expect(canTransitionEnquiry("QUALIFIED", "QUOTATION_IN_PROGRESS")).toBe(true);
    expect(canTransitionEnquiry("QUOTATION_IN_PROGRESS", "QUOTATION_SENT")).toBe(true);
    expect(canTransitionEnquiry("QUOTATION_SENT", "QUOTATION_IN_PROGRESS")).toBe(true);
    expect(canTransitionEnquiry("QUOTATION_SENT", "WON")).toBe(true);
    expect(canTransitionEnquiry("LOST", "CONTACTED")).toBe(true);
    for (const s of ["NEW", "CONTACTED", "QUALIFIED", "QUOTATION_IN_PROGRESS", "QUOTATION_SENT"]) {
      expect(canTransitionEnquiry(s as never, "LOST"), s).toBe(true);
    }
  });

  it("refuses skipping to WON, leaving WON, and staying in place", () => {
    expect(canTransitionEnquiry("NEW", "WON")).toBe(false);
    expect(canTransitionEnquiry("NEW", "QUOTATION_SENT")).toBe(false);
    expect(canTransitionEnquiry("WON", "LOST")).toBe(false);
    expect(ENQUIRY_TRANSITIONS.WON).toEqual([]);
    for (const s of ENQUIRY_STATUSES) expect(canTransitionEnquiry(s, s), s).toBe(false);
  });

  it("LOST needs a reason code; other targets take none", () => {
    const base = { expectedVersion: 1 };
    expect(changeEnquiryStatusRequestSchema.safeParse({ ...base, to: "LOST" }).success).toBe(false);
    expect(
      changeEnquiryStatusRequestSchema.safeParse({ ...base, to: "LOST", lostReason: "PRICE" })
        .success,
    ).toBe(true);
    expect(
      changeEnquiryStatusRequestSchema.safeParse({
        ...base,
        to: "CONTACTED",
        lostReason: "PRICE",
      }).success,
    ).toBe(false);
  });
});

describe("enquiry requests", () => {
  it("needs only customer, destinations and adults; the rest defaults", () => {
    const r = createEnquiryRequestSchema.parse(minimal);
    expect(r).toMatchObject({
      priority: "NORMAL",
      tripType: "DOMESTIC",
      flexibleDates: false,
      childAges: [],
      infants: 0,
    });
    expect(createEnquiryRequestSchema.safeParse({ ...minimal, destinations: [] }).success).toBe(
      false,
    );
    expect(createEnquiryRequestSchema.safeParse({ ...minimal, adults: 0 }).success).toBe(false);
  });

  it("checks dates and nights together", () => {
    const dated = { ...minimal, travelStart: "2027-01-10", travelEnd: "2027-01-15" };
    expect(createEnquiryRequestSchema.safeParse(dated).success).toBe(true);
    expect(createEnquiryRequestSchema.safeParse({ ...dated, nights: 5 }).success).toBe(true);
    expect(createEnquiryRequestSchema.safeParse({ ...dated, nights: 4 }).success).toBe(false);
    expect(
      createEnquiryRequestSchema.safeParse({ ...dated, travelEnd: "2027-01-09" }).success,
    ).toBe(false);
    expect(createEnquiryRequestSchema.safeParse({ ...minimal, nights: 6 }).success).toBe(true);
  });

  it("budget is a non-negative paise string, never a float", () => {
    expect(createEnquiryRequestSchema.safeParse({ ...minimal, budgetPaise: "0" }).success).toBe(
      true,
    );
    expect(createEnquiryRequestSchema.safeParse({ ...minimal, budgetPaise: "-1" }).success).toBe(
      false,
    );
    expect(createEnquiryRequestSchema.safeParse({ ...minimal, budgetPaise: 1500.5 }).success).toBe(
      false,
    );
  });

  it("child ages are 0–17; status, owner and archive are not editable through create or PATCH", () => {
    expect(createEnquiryRequestSchema.safeParse({ ...minimal, childAges: [18] }).success).toBe(
      false,
    );
    expect(createEnquiryRequestSchema.safeParse({ ...minimal, status: "WON" }).success).toBe(false);
    expect(
      updateEnquiryRequestSchema.safeParse({ expectedVersion: 1, status: "WON" }).success,
    ).toBe(false);
    expect(
      updateEnquiryRequestSchema.safeParse({ expectedVersion: 1, ownerEmployeeId: EMP }).success,
    ).toBe(false);
    expect(updateEnquiryRequestSchema.safeParse({ expectedVersion: 1 }).success).toBe(false);
    expect(
      updateEnquiryRequestSchema.safeParse({ expectedVersion: 1, budgetPaise: null }).success,
    ).toBe(true);
  });
});

describe("enquiry views", () => {
  it("detail and summary are strict", () => {
    expect(enquiryDetailSchema.safeParse(detail).success).toBe(true);
    expect(enquiryDetailSchema.safeParse({ ...detail, marginPaise: "1" }).success).toBe(false);
    const { customer, ...rest } = detail;
    void rest;
    expect(
      enquirySummarySchema.safeParse({
        id: ID,
        customer: { id: customer.id, displayName: customer.displayName },
        status: "NEW",
        priority: "HIGH",
        destinations: ["Goa"],
        travelStart: null,
        travelEnd: null,
        nights: null,
        adults: 2,
        childAges: [],
        infants: 0,
        budgetPaise: null,
        owner: ref,
        archived: false,
        updatedAt: AT,
      }).success,
    ).toBe(true);
  });

  it("carry no supplier cost, rate, margin or payment field", () => {
    const keys = [...shapeKeys(enquiryDetailSchema), ...shapeKeys(enquirySummarySchema)];
    expect(
      keys.filter((k) =>
        /cost|rate|margin|profit|supplier|payment|commission|markup|invoice|passport/i.test(k),
      ),
    ).toEqual([]);
  });

  it("list query only narrows (filters, no owner override of scope)", () => {
    expect(enquiryListQuerySchema.parse({})).toMatchObject({
      page: 1,
      pageSize: 25,
      includeArchived: false,
      sort: "-updatedAt",
    });
    expect(enquiryListQuerySchema.safeParse({ status: "BOOKED" }).success).toBe(false);
    expect(enquiryListQuerySchema.safeParse({ scope: "all" }).success).toBe(false);
  });
});

describe("enquiry timeline payloads", () => {
  const types = (Object.keys(TIMELINE_EVENT_REGISTRY) as TimelineEventType[]).filter(
    (t) => TIMELINE_EVENT_REGISTRY[t].producer === "CRM-4-BE",
  );

  it("cover exactly the CRM-4 event types", () => {
    expect(Object.keys(ENQUIRY_ACTIVITY_PAYLOADS).sort()).toEqual([...types].sort());
  });

  it("hold ids and fixed codes only", () => {
    for (const [type, schema] of Object.entries(ENQUIRY_ACTIVITY_PAYLOADS)) {
      for (const k of leafKinds(schema))
        expect(k, type).toMatch(/^(string:uuid|enum|array<enum>)$/);
    }
  });
});

describe("enquiry routes", () => {
  it("use existing permission keys: enquiries.* for enquiries, crm.* for enquiry notes", () => {
    for (const r of ENQUIRY_ROUTES) {
      expect(PERMISSION_KEYS).toContain(r.permission);
      expect(
        r.permission.startsWith(r.path.endsWith("/notes") ? "crm." : "enquiries."),
        r.path,
      ).toBe(true);
    }
  });

  it("list each method and path once, with no delete route", () => {
    const ids = ENQUIRY_ROUTES.map((r) => `${r.method} ${r.path}`);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ENQUIRY_ROUTES.some((r) => r.method === "DELETE")).toBe(false);
  });
});

describe("enquiry stages and dashboard filters (CRM-6, D-083)", () => {
  it("splits every status into exactly one stage", () => {
    expect(ENQUIRY_STAGES).toEqual({
      lead: ["NEW", "CONTACTED"],
      active: ["QUALIFIED", "QUOTATION_IN_PROGRESS", "QUOTATION_SENT"],
      closed: ["WON", "LOST"],
    });
    const all = Object.values(ENQUIRY_STAGES).flat();
    expect([...all].sort()).toEqual([...ENQUIRY_STATUSES].sort());
  });

  it("the list takes a stage and a created-from IST date, which only narrow", () => {
    expect(
      enquiryListQuerySchema.parse({ stage: "active", createdFrom: "2026-12-01" }),
    ).toMatchObject({ stage: "active", createdFrom: "2026-12-01" });
    expect(() => enquiryListQuerySchema.parse({ stage: "on_hold" })).toThrow();
    expect(() => enquiryListQuerySchema.parse({ createdFrom: "2026-12-01T00:00:00Z" })).toThrow();
  });
});
