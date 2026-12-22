import { describe, expect, it } from "vitest";
import { AUDIT_ACTIONS } from "./admin.js";
import {
  HOTEL_COMMERCIAL_KEY,
  HOTEL_RATES_ROUTES,
  HOTEL_RATES_SENSITIVE_ROUTES,
  MAX_VALIDITY_DAYS,
  availabilityOn,
  availabilityQuerySchema,
  createAvailabilityRequestSchema,
  createContractRequestSchema,
  createRateRequestSchema,
  createRoomCategoryRequestSchema,
  daysBetween,
  hotelRateSchema,
  isoWeekday,
  rateAppliesOn,
  ratesConflict,
  reviseRateRequestSchema,
  roomCategorySchema,
  updateContractRequestSchema,
  updateRoomCategoryRequestSchema,
  weekdaysSchema,
} from "./hotel-rates.js";
import { PERMISSION_KEYS } from "./permissions.js";

const ID = "0193a9f2-6c1e-7b3a-9f00-000000000001";
const ID2 = "0193a9f2-6c1e-7b3a-9f00-000000000002";
const NOW = "2026-12-16T10:00:00.000Z";
const rate = (extra: Record<string, unknown> = {}) => ({
  roomCategoryId: ID,
  mealPlan: "CP",
  seasonName: "Peak winter",
  validFrom: "2026-12-20",
  validTo: "2027-01-05",
  currency: "INR",
  singleMinor: "450000",
  doubleMinor: "520000",
  extraAdultMinor: "150000",
  childWithBedMinor: null,
  childNoBedMinor: "80000",
  taxInclusive: false,
  ...extra,
});

describe("calendar helpers", () => {
  it("isoWeekday: 1 = Monday … 7 = Sunday", () => {
    expect(isoWeekday("2026-12-14")).toBe(1); // Monday
    expect(isoWeekday("2026-12-19")).toBe(6); // Saturday
    expect(isoWeekday("2026-12-20")).toBe(7); // Sunday
  });

  it("daysBetween counts calendar days across month, year and leap boundaries", () => {
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
    expect(daysBetween("2026-12-16", "2026-12-16")).toBe(0);
  });
});

describe("weekdays", () => {
  it("accepts ascending unique days 1–7", () => {
    expect(weekdaysSchema.parse([5, 6])).toEqual([5, 6]);
    for (const bad of [[], [0], [8], [6, 5], [5, 5], [1.5]])
      expect(weekdaysSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
});

describe("room categories", () => {
  it("occupancy must fit: adults ≤ occupancy ≤ adults + children", () => {
    const ok = { name: "Deluxe", maxAdults: 2, maxChildren: 1, maxOccupancy: 3 };
    expect(createRoomCategoryRequestSchema.parse(ok)).toMatchObject(ok);
    expect(createRoomCategoryRequestSchema.safeParse({ ...ok, maxOccupancy: 1 }).success).toBe(
      false,
    );
    expect(createRoomCategoryRequestSchema.safeParse({ ...ok, maxOccupancy: 4 }).success).toBe(
      false,
    );
    expect(createRoomCategoryRequestSchema.safeParse({ ...ok, maxAdults: 0 }).success).toBe(false);
  });

  it("update needs a change and sends occupancy as a whole", () => {
    expect(updateRoomCategoryRequestSchema.safeParse({ expectedVersion: 1 }).success).toBe(false);
    expect(
      updateRoomCategoryRequestSchema.safeParse({ expectedVersion: 1, maxAdults: 3 }).success,
    ).toBe(false);
    expect(
      updateRoomCategoryRequestSchema.parse({
        expectedVersion: 1,
        occupancy: { maxAdults: 3, maxChildren: 0, maxOccupancy: 3 },
      }).occupancy,
    ).toEqual({ maxAdults: 3, maxChildren: 0, maxOccupancy: 3 });
  });

  it("the room view carries no commercial key", () => {
    const room = roomCategorySchema.parse({
      id: ID,
      hotelId: ID2,
      name: "Deluxe",
      maxAdults: 2,
      maxChildren: 1,
      maxOccupancy: 3,
      bedType: "KING",
      description: null,
      archived: false,
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
    });
    for (const k of Object.keys(room)) expect(k, k).not.toMatch(HOTEL_COMMERCIAL_KEY);
  });
});

describe("contracts", () => {
  it("range: validTo ≥ validFrom and at most MAX_VALIDITY_DAYS", () => {
    const base = { name: "FY27 contract", validFrom: "2027-04-01", validTo: "2028-03-31" };
    expect(createContractRequestSchema.parse(base)).toMatchObject(base);
    expect(createContractRequestSchema.safeParse({ ...base, validTo: "2027-03-31" }).success).toBe(
      false,
    );
    expect(createContractRequestSchema.safeParse({ ...base, validTo: "2029-04-02" }).success).toBe(
      false,
    );
    expect(MAX_VALIDITY_DAYS).toBe(731);
  });

  it("update sends dates together and needs a change", () => {
    expect(updateContractRequestSchema.safeParse({ expectedVersion: 1 }).success).toBe(false);
    expect(
      updateContractRequestSchema.safeParse({ expectedVersion: 1, validFrom: "2027-01-01" })
        .success,
    ).toBe(false);
    expect(
      updateContractRequestSchema.safeParse({
        expectedVersion: 1,
        validity: { validFrom: "2027-02-01", validTo: "2027-01-01" },
      }).success,
    ).toBe(false);
  });
});

describe("rates", () => {
  it("defaults: every day of the week, no contract, optional amounts not offered", () => {
    expect(createRateRequestSchema.parse(rate())).toMatchObject({
      days: [1, 2, 3, 4, 5, 6, 7],
      contractId: null,
    });
    const bare = rate();
    delete (bare as Record<string, unknown>).extraAdultMinor;
    delete (bare as Record<string, unknown>).childNoBedMinor;
    delete (bare as Record<string, unknown>).childWithBedMinor;
    expect(createRateRequestSchema.parse(bare)).toMatchObject({
      extraAdultMinor: null,
      childWithBedMinor: null,
      childNoBedMinor: null,
    });
  });

  it("amounts are non-negative integer strings; null means not offered; single and double are required", () => {
    for (const bad of [
      { singleMinor: "-1" },
      { doubleMinor: "12.50" },
      { doubleMinor: 5200 },
      { singleMinor: null },
      { extraAdultMinor: "abc" },
      { currency: "XYZ" },
    ])
      expect(createRateRequestSchema.safeParse(rate(bad)).success, JSON.stringify(bad)).toBe(false);
    expect(createRateRequestSchema.safeParse(rate({ childWithBedMinor: "0" })).success).toBe(true);
  });

  it("rejects an inverted range, an over-long one and unknown fields", () => {
    expect(createRateRequestSchema.safeParse(rate({ validTo: "2026-12-19" })).success).toBe(false);
    expect(createRateRequestSchema.safeParse(rate({ validTo: "2028-12-21" })).success).toBe(false);
    expect(createRateRequestSchema.safeParse(rate({ marginBps: 100 })).success).toBe(false);
  });

  it("a revision carries a reason, the old version and a whole new rate", () => {
    expect(
      reviseRateRequestSchema.safeParse({
        expectedVersion: 1,
        reason: "New rate card",
        rate: rate(),
      }).success,
    ).toBe(true);
    expect(
      reviseRateRequestSchema.safeParse({ expectedVersion: 1, reason: "x", rate: rate() }).success,
    ).toBe(false);
  });

  it("the rate view round-trips", () => {
    const view = {
      ...createRateRequestSchema.parse(rate({ days: [6, 7] })),
      id: ID2,
      hotelId: ID,
      roomCategory: { id: ID, name: "Deluxe", archived: false },
      contract: null,
      status: "ACTIVE",
      supersedesId: null,
      supersededById: null,
      endReason: null,
      createdBy: { employeeId: ID, name: "Hotel manager" },
      version: 1,
      createdAt: NOW,
    };
    delete (view as Record<string, unknown>).roomCategoryId;
    delete (view as Record<string, unknown>).contractId;
    expect(hotelRateSchema.parse(view)).toEqual(view);
  });

  it("rateAppliesOn: inside the range and on one of the days", () => {
    const weekend = { validFrom: "2026-12-01", validTo: "2026-12-31", days: [6, 7] };
    expect(rateAppliesOn(weekend, "2026-12-19")).toBe(true); // Saturday
    expect(rateAppliesOn(weekend, "2026-12-18")).toBe(false); // Friday
    expect(rateAppliesOn(weekend, "2027-01-02")).toBe(false); // Saturday, outside
    expect(rateAppliesOn(weekend, "2026-12-01")).toBe(false); // Tuesday, first day
  });

  it("ratesConflict: overlapping ranges with a shared day that falls inside the overlap", () => {
    const all = [1, 2, 3, 4, 5, 6, 7];
    const dec = { validFrom: "2026-12-01", validTo: "2026-12-31" };
    expect(ratesConflict({ ...dec, days: all }, { ...dec, days: [6, 7] })).toBe(true);
    // Weekday and weekend rates side by side never conflict.
    expect(ratesConflict({ ...dec, days: [1, 2, 3, 4, 5] }, { ...dec, days: [6, 7] })).toBe(false);
    // Ranges that only touch end-to-start do not overlap; the end date is inclusive.
    expect(
      ratesConflict(
        { validFrom: "2026-12-01", validTo: "2026-12-15", days: all },
        { validFrom: "2026-12-16", validTo: "2026-12-31", days: all },
      ),
    ).toBe(false);
    expect(
      ratesConflict(
        { validFrom: "2026-12-01", validTo: "2026-12-16", days: all },
        { validFrom: "2026-12-16", validTo: "2026-12-31", days: all },
      ),
    ).toBe(true);
    // One-day overlap on a Wednesday against a weekend-only rate: no shared applicable date.
    expect(
      ratesConflict(
        { validFrom: "2026-12-01", validTo: "2026-12-16", days: all },
        { validFrom: "2026-12-16", validTo: "2026-12-31", days: [6, 7] },
      ),
    ).toBe(false);
    // Three-day overlap Fri–Sun against Saturday only: Saturday falls inside.
    expect(
      ratesConflict(
        { validFrom: "2026-12-01", validTo: "2026-12-20", days: all },
        { validFrom: "2026-12-18", validTo: "2026-12-31", days: [6] },
      ),
    ).toBe(true);
    // The overlap wraps past Sunday: Sat 19 – Tue 22 contains Monday.
    expect(
      ratesConflict(
        { validFrom: "2026-12-19", validTo: "2026-12-22", days: [1] },
        { validFrom: "2026-12-01", validTo: "2026-12-31", days: [1, 2] },
      ),
    ).toBe(true);
  });
});

describe("availability", () => {
  it("period and query ranges", () => {
    const p = createAvailabilityRequestSchema.parse({
      dateFrom: "2026-12-24",
      dateTo: "2026-12-26",
      status: "STOP_SALE",
    });
    expect(p.roomCategoryId).toBeNull();
    expect(
      createAvailabilityRequestSchema.safeParse({
        dateFrom: "2026-12-24",
        dateTo: "2026-12-23",
        status: "AVAILABLE",
      }).success,
    ).toBe(false);
    expect(
      availabilityQuerySchema.safeParse({ from: "2026-01-01", to: "2027-01-02" }).success,
    ).toBe(false);
    expect(
      availabilityQuerySchema.safeParse({ from: "2026-01-01", to: "2027-01-01" }).success,
    ).toBe(true);
  });

  it("availabilityOn: newest covering period wins; whole-hotel periods count for every room", () => {
    const at = (min: number) => `2026-12-16T10:${String(min).padStart(2, "0")}:00.000Z`;
    const periods = [
      {
        roomCategory: null,
        dateFrom: "2026-12-20",
        dateTo: "2026-12-31",
        status: "ON_REQUEST" as const,
        createdAt: at(1),
      },
      {
        roomCategory: { id: ID },
        dateFrom: "2026-12-24",
        dateTo: "2026-12-26",
        status: "STOP_SALE" as const,
        createdAt: at(2),
      },
      {
        roomCategory: { id: ID2 },
        dateFrom: "2026-12-24",
        dateTo: "2026-12-26",
        status: "AVAILABLE" as const,
        createdAt: at(3),
      },
    ];
    expect(availabilityOn(periods, ID, "2026-12-19")).toBe("AVAILABLE");
    expect(availabilityOn(periods, ID, "2026-12-21")).toBe("ON_REQUEST");
    expect(availabilityOn(periods, ID, "2026-12-25")).toBe("STOP_SALE");
    expect(availabilityOn(periods, ID2, "2026-12-25")).toBe("AVAILABLE");
    expect(availabilityOn(periods, ID2, "2026-12-27")).toBe("ON_REQUEST");
  });
});

describe("routes and audit", () => {
  it("17 routes on hotels.* keys; the commercial ones are flagged for sensitive.hotel_rates", () => {
    expect(HOTEL_RATES_ROUTES).toHaveLength(17);
    const keys = HOTEL_RATES_ROUTES.map((r) => `${r.method} ${r.path}`);
    expect(new Set(keys).size).toBe(17);
    for (const r of HOTEL_RATES_ROUTES) {
      expect(PERMISSION_KEYS).toContain(r.permission);
      expect(r.permission).toBe(r.method === "GET" ? "hotels.view" : "hotels.edit");
    }
    for (const k of HOTEL_RATES_SENSITIVE_ROUTES) expect(keys).toContain(k);
    expect(HOTEL_RATES_SENSITIVE_ROUTES.every((k) => /contract|rate/.test(k))).toBe(true);
    expect(keys.filter((k) => /contract|rate/.test(k)).sort()).toEqual(
      [...HOTEL_RATES_SENSITIVE_ROUTES].sort(),
    );
  });

  it("every SUP-2 write has an audit action in the hotels module", () => {
    for (const a of [
      "HOTEL_ROOM_CREATED",
      "HOTEL_ROOM_UPDATED",
      "HOTEL_ROOM_ARCHIVED",
      "HOTEL_ROOM_RESTORED",
      "HOTEL_CONTRACT_CREATED",
      "HOTEL_CONTRACT_UPDATED",
      "HOTEL_CONTRACT_CANCELLED",
      "HOTEL_RATE_CREATED",
      "HOTEL_RATE_REVISED",
      "HOTEL_RATE_RETIRED",
      "HOTEL_AVAILABILITY_SET",
      "HOTEL_AVAILABILITY_REMOVED",
    ])
      expect(AUDIT_ACTIONS[a as keyof typeof AUDIT_ACTIONS], a).toEqual({
        category: "suppliers",
        module: "hotels",
      });
  });
});
