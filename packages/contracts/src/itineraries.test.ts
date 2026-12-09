import { describe, expect, it } from "vitest";
import { AUDIT_ACTIONS } from "./admin.js";
import {
  createItineraryRequestSchema,
  ITINERARY_FORBIDDEN_KEY,
  ITINERARY_ROUTES,
  itineraryDetailSchema,
  optionLetter,
  replaceItineraryDaysRequestSchema,
  updateItineraryRequestSchema,
} from "./itineraries.js";

const ID = "01a25880-fa8d-7518-b867-3b56efb59c35";
const ID2 = "01a25880-fab0-75bc-b9a0-2ccf21df29f9";

const baseCreate = {
  enquiryId: ID,
  title: "Kerala family break",
  destinations: ["Kochi", "Munnar"],
  nights: 4,
  adults: 2,
};

function keysOf(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) v.forEach((x) => keysOf(x, out));
  else if (v !== null && typeof v === "object")
    for (const [k, x] of Object.entries(v)) {
      out.push(k);
      keysOf(x, out);
    }
  return out;
}

const detail = {
  id: ID,
  enquiryId: ID2,
  optionNo: 2,
  title: "Kerala family break",
  status: "DRAFT",
  destinations: ["Kochi"],
  travelStart: "2027-01-10",
  travelEnd: "2027-01-14",
  nights: 4,
  dayCount: 1,
  archived: false,
  updatedAt: "2026-12-09T10:00:00.000Z",
  adults: 2,
  childAges: [7],
  infants: 0,
  summary: null,
  inclusions: ["Breakfast"],
  exclusions: ["Flights"],
  days: [
    {
      id: ID,
      dayNo: 1,
      date: "2027-01-10",
      title: "Arrive Kochi",
      description: null,
      overnightCity: "Kochi",
      items: [
        {
          kind: "HOTEL_STAY",
          id: ID,
          hotel: {
            id: ID2,
            name: "Harbour Inn",
            city: "Kochi",
            starCategory: null,
            available: true,
          },
          nights: 2,
          rooms: 1,
          mealPlan: "CP",
          roomDescription: null,
        },
        {
          kind: "VEHICLE",
          id: ID2,
          vehicle: { id: ID, name: "Innova", vehicleType: "MUV", seats: 7, available: false },
          description: null,
        },
        { kind: "ACTIVITY", id: ID, title: "Fort Kochi walk", description: null },
        { kind: "NOTE", id: ID2, description: "Early check-in requested" },
      ],
    },
  ],
  owner: { employeeId: ID, name: "Sales One" },
  createdAt: "2026-12-09T10:00:00.000Z",
  version: 3,
  allowedActions: ["edit", "duplicate", "archive"],
};

describe("ENG-2 itinerary routes", () => {
  it("has the eight routes with itinerary keys only", () => {
    expect(ITINERARY_ROUTES).toHaveLength(8);
    for (const r of ITINERARY_ROUTES) {
      expect(r.path.startsWith("/itineraries")).toBe(true);
      expect(r.permission.startsWith("itineraries.")).toBe(true);
    }
  });
});

describe("ENG-2 requests", () => {
  it("creates with defaults", () => {
    const r = createItineraryRequestSchema.parse(baseCreate);
    expect(r).toMatchObject({ childAges: [], infants: 0, inclusions: [], exclusions: [] });
  });
  it("rejects dates that disagree with nights or run backwards", () => {
    expect(
      createItineraryRequestSchema.safeParse({
        ...baseCreate,
        travelStart: "2027-01-10",
        travelEnd: "2027-01-13",
      }).success,
    ).toBe(false);
    expect(
      createItineraryRequestSchema.safeParse({
        ...baseCreate,
        travelStart: "2027-01-10",
        travelEnd: "2027-01-09",
      }).success,
    ).toBe(false);
    expect(
      createItineraryRequestSchema.safeParse({
        ...baseCreate,
        travelStart: "2027-01-10",
        travelEnd: "2027-01-14",
      }).success,
    ).toBe(true);
  });
  it("accepts no cost, price, owner or option number fields", () => {
    for (const extra of [{ costPaise: 1 }, { price: 1 }, { ownerId: ID }, { optionNo: 3 }])
      expect(createItineraryRequestSchema.safeParse({ ...baseCreate, ...extra }).success).toBe(
        false,
      );
  });
  it("requires expectedVersion on update", () => {
    expect(updateItineraryRequestSchema.safeParse({ title: "x" }).success).toBe(false);
    expect(updateItineraryRequestSchema.safeParse({ expectedVersion: 1, title: "x" }).success).toBe(
      true,
    );
  });
  it("validates day items by kind and refuses item prices", () => {
    const ok = replaceItineraryDaysRequestSchema.parse({
      expectedVersion: 1,
      days: [
        {
          title: "Day 1",
          items: [
            { kind: "HOTEL_STAY", hotelId: ID, nights: 2, rooms: 1, mealPlan: "MAP" },
            { kind: "VEHICLE", vehicleId: ID2 },
            { kind: "ACTIVITY", title: "Boat ride" },
            { kind: "NOTE", description: "Free evening" },
          ],
        },
        { title: "Day 2" },
      ],
    });
    expect(ok.days[1]?.items).toEqual([]);
    const bad = (item: object) =>
      replaceItineraryDaysRequestSchema.safeParse({
        expectedVersion: 1,
        days: [{ title: "Day 1", items: [item] }],
      }).success;
    expect(bad({ kind: "HOTEL_STAY", hotelId: ID, nights: 0, rooms: 1 })).toBe(false);
    expect(bad({ kind: "HOTEL_STAY", hotelId: ID, nights: 1, rooms: 1, ratePaise: 100 })).toBe(
      false,
    );
    expect(bad({ kind: "VEHICLE", vehicleId: ID, supplierId: ID })).toBe(false);
    expect(bad({ kind: "FLIGHT", description: "x" })).toBe(false);
  });
});

describe("ENG-2 views", () => {
  it("parses a full detail and holds no forbidden key", () => {
    const d = itineraryDetailSchema.parse(detail);
    expect(keysOf(d).filter((k) => ITINERARY_FORBIDDEN_KEY.test(k))).toEqual([]);
  });
  it("is strict: a leaked supplier or cost key fails", () => {
    const leakHotel = structuredClone(detail);
    const stay = leakHotel.days[0]?.items[0] as { hotel: Record<string, unknown> } | undefined;
    if (!stay) throw new Error("fixture");
    stay.hotel.supplierId = ID;
    expect(itineraryDetailSchema.safeParse(leakHotel).success).toBe(false);
    expect(itineraryDetailSchema.safeParse({ ...detail, costPaise: 1 }).success).toBe(false);
  });
  it("the forbidden-key scanner catches cost-like keys", () => {
    for (const k of ["supplierId", "costPaise", "ratePaise", "marginBps", "gstin", "internalNotes"])
      expect(ITINERARY_FORBIDDEN_KEY.test(k)).toBe(true);
  });
});

describe("ENG-2 helpers and audit", () => {
  it("letters options", () => {
    expect([1, 2, 26, 27, 52].map(optionLetter)).toEqual(["A", "B", "Z", "AA", "AZ"]);
  });
  it("registers itinerary audit actions", () => {
    for (const a of ["CREATED", "UPDATED", "DAYS_UPDATED", "ARCHIVED", "RESTORED"])
      expect(AUDIT_ACTIONS).toHaveProperty(`ITINERARY_${a}`);
  });
});
