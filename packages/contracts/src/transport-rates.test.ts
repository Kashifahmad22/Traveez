import { describe, expect, it } from "vitest";
import { AUDIT_ACTIONS } from "./admin.js";
import { vehicleDetailSchema } from "./catalog.js";
import {
  TRANSPORT_COMMERCIAL_KEY,
  TRANSPORT_RATES_ROUTES,
  TRANSPORT_RATES_SENSITIVE_ROUTES,
  createTransportRateRequestSchema,
  createVehicleAvailabilityRequestSchema,
  reviseTransportRateRequestSchema,
  transportRateKey,
  transportRateSchema,
  transportRatesConflict,
  vehicleAvailabilityOn,
} from "./transport-rates.js";
import { PERMISSION_KEYS, SENSITIVE_PERMISSIONS } from "./permissions.js";

const ID = "0193a9f2-6c1e-7b3a-9f00-000000000001";
const NOW = "2026-12-16T10:00:00.000Z";
const perDay = (extra: Record<string, unknown> = {}) => ({
  basis: "PER_DAY",
  name: "Winter local",
  validFrom: "2026-12-20",
  validTo: "2027-01-05",
  currency: "INR",
  amountMinor: "350000",
  includedKm: 250,
  extraKmMinor: "1800",
  taxInclusive: false,
  ...extra,
});
const transfer = (extra: Record<string, unknown> = {}) =>
  perDay({
    basis: "PER_TRANSFER",
    name: "Airport drop",
    includedKm: undefined,
    extraKmMinor: undefined,
    routeFrom: "Goa Airport (GOI)",
    routeTo: "Calangute",
    ...extra,
  });

describe("createTransportRateRequestSchema", () => {
  it("accepts a per-day rate with included and extra km; defaults days, charges, route", () => {
    const r = createTransportRateRequestSchema.parse(perDay());
    expect(r.days).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(r.charges).toEqual([]);
    expect(r.routeFrom).toBeNull();
    expect(r.minKmPerDay).toBeNull();
  });

  it("requires both route ends for a transfer and refuses km fields on it", () => {
    expect(createTransportRateRequestSchema.safeParse(transfer()).success).toBe(true);
    expect(
      createTransportRateRequestSchema.safeParse(transfer({ routeTo: undefined })).success,
    ).toBe(false);
    expect(createTransportRateRequestSchema.safeParse(transfer({ includedKm: 40 })).success).toBe(
      false,
    );
  });

  it("allows minKmPerDay only on a per-km rate", () => {
    const perKm = perDay({ basis: "PER_KM", includedKm: undefined, extraKmMinor: undefined });
    expect(createTransportRateRequestSchema.safeParse({ ...perKm, minKmPerDay: 250 }).success).toBe(
      true,
    );
    expect(createTransportRateRequestSchema.safeParse(perDay({ minKmPerDay: 250 })).success).toBe(
      false,
    );
    expect(createTransportRateRequestSchema.safeParse({ ...perKm, includedKm: 10 }).success).toBe(
      false,
    );
  });

  it("refuses a route on a per-day or per-km rate, allows one on a package", () => {
    expect(
      createTransportRateRequestSchema.safeParse(perDay({ routeFrom: "A", routeTo: "B" })).success,
    ).toBe(false);
    const pkg = perDay({
      basis: "PACKAGE",
      name: "North Goa sightseeing",
      routeFrom: "Panaji",
      routeTo: "Panaji",
    });
    expect(createTransportRateRequestSchema.safeParse(pkg).success).toBe(true);
  });

  it("refuses floats, negatives and an inverted range", () => {
    expect(
      createTransportRateRequestSchema.safeParse(perDay({ amountMinor: 3500.5 })).success,
    ).toBe(false);
    expect(createTransportRateRequestSchema.safeParse(perDay({ amountMinor: "-1" })).success).toBe(
      false,
    );
    expect(
      createTransportRateRequestSchema.safeParse(perDay({ validTo: "2026-12-19" })).success,
    ).toBe(false);
  });

  it("charges: an amount unless at actuals, each type once (so at most 6)", () => {
    const ok = perDay({
      charges: [
        { type: "DRIVER_ALLOWANCE", basis: "PER_DAY", amountMinor: "30000" },
        { type: "TOLL", basis: "AT_ACTUALS", amountMinor: null },
      ],
    });
    expect(createTransportRateRequestSchema.safeParse(ok).success).toBe(true);
    const noAmount = perDay({
      charges: [{ type: "NIGHT_CHARGE", basis: "PER_NIGHT", amountMinor: null }],
    });
    expect(createTransportRateRequestSchema.safeParse(noAmount).success).toBe(false);
    const actualsWithAmount = perDay({
      charges: [{ type: "PARKING", basis: "AT_ACTUALS", amountMinor: "100" }],
    });
    expect(createTransportRateRequestSchema.safeParse(actualsWithAmount).success).toBe(false);
    const dup = perDay({
      charges: [
        { type: "TOLL", basis: "AT_ACTUALS", amountMinor: null },
        { type: "TOLL", basis: "PER_TRIP", amountMinor: "100" },
      ],
    });
    expect(createTransportRateRequestSchema.safeParse(dup).success).toBe(false);
    const other = perDay({
      charges: [{ type: "OTHER", basis: "PER_TRIP", amountMinor: "100" }],
    });
    expect(createTransportRateRequestSchema.safeParse(other).success).toBe(false);
    const otherNamed = perDay({
      charges: [{ type: "OTHER", basis: "PER_TRIP", amountMinor: "100", label: "Hill surcharge" }],
    });
    expect(createTransportRateRequestSchema.safeParse(otherNamed).success).toBe(true);
  });

  it("a revision carries the whole new rate", () => {
    expect(
      reviseTransportRateRequestSchema.safeParse({
        expectedVersion: 1,
        reason: "Fuel price rise",
        rate: perDay(),
      }).success,
    ).toBe(true);
    expect(
      reviseTransportRateRequestSchema.safeParse({
        expectedVersion: 1,
        reason: "x",
        rate: perDay(),
      }).success,
    ).toBe(false);
  });
});

describe("transportRateKey and transportRatesConflict", () => {
  it("keys per-day and per-km by basis alone, transfers by route, packages by name (case and space blind)", () => {
    expect(transportRateKey({ basis: "PER_DAY", name: "A", routeFrom: null, routeTo: null })).toBe(
      "PER_DAY",
    );
    expect(
      transportRateKey({
        basis: "PER_TRANSFER",
        name: "x",
        routeFrom: " Goa  Airport ",
        routeTo: "Calangute",
      }),
    ).toBe(
      transportRateKey({
        basis: "PER_TRANSFER",
        name: "y",
        routeFrom: "goa airport",
        routeTo: "CALANGUTE",
      }),
    );
    expect(
      transportRateKey({ basis: "PER_TRANSFER", name: "x", routeFrom: "A", routeTo: "B" }),
    ).not.toBe(
      transportRateKey({ basis: "PER_TRANSFER", name: "x", routeFrom: "B", routeTo: "A" }),
    );
    expect(
      transportRateKey({ basis: "PACKAGE", name: "North Goa", routeFrom: null, routeTo: null }),
    ).toBe(
      transportRateKey({ basis: "PACKAGE", name: "north  goa", routeFrom: "X", routeTo: "Y" }),
    );
  });

  it("conflicts only with the same key, overlapping dates and a shared weekday", () => {
    const a = {
      basis: "PER_DAY",
      name: "A",
      routeFrom: null,
      routeTo: null,
      validFrom: "2027-01-01",
      validTo: "2027-01-31",
      days: [1, 2, 3, 4, 5],
    } as const;
    expect(
      transportRatesConflict(a, { ...a, validFrom: "2027-01-29", validTo: "2027-02-10" }),
    ).toBe(true);
    // 31 Jan 2027 is a Sunday: a one-day overlap on it shares no weekday with a Mon–Fri rate
    expect(
      transportRatesConflict(a, { ...a, validFrom: "2027-01-31", validTo: "2027-02-10" }),
    ).toBe(false);
    expect(transportRatesConflict(a, { ...a, days: [6, 7] })).toBe(false);
    expect(transportRatesConflict(a, { ...a, basis: "PER_KM" })).toBe(false);
    expect(
      transportRatesConflict(a, { ...a, validFrom: "2027-02-01", validTo: "2027-02-10" }),
    ).toBe(false);
  });
});

describe("vehicle availability", () => {
  it("validates the window", () => {
    expect(
      createVehicleAvailabilityRequestSchema.safeParse({
        dateFrom: "2027-01-01",
        dateTo: "2027-01-03",
        status: "UNAVAILABLE",
      }).success,
    ).toBe(true);
    expect(
      createVehicleAvailabilityRequestSchema.safeParse({
        dateFrom: "2027-01-03",
        dateTo: "2027-01-01",
        status: "UNAVAILABLE",
      }).success,
    ).toBe(false);
    expect(
      createVehicleAvailabilityRequestSchema.safeParse({
        dateFrom: "2027-01-01",
        dateTo: "2027-01-03",
        status: "STOP_SALE",
      }).success,
    ).toBe(false);
  });

  it("the newest covering period wins; AVAILABLE when none covers the date", () => {
    const periods = [
      {
        dateFrom: "2027-01-01",
        dateTo: "2027-01-10",
        status: "UNAVAILABLE",
        createdAt: "2026-12-01T00:00:00.000Z",
      },
      {
        dateFrom: "2027-01-05",
        dateTo: "2027-01-06",
        status: "ON_REQUEST",
        createdAt: "2026-12-02T00:00:00.000Z",
      },
    ] as const;
    expect(vehicleAvailabilityOn(periods, "2027-01-02")).toBe("UNAVAILABLE");
    expect(vehicleAvailabilityOn(periods, "2027-01-05")).toBe("ON_REQUEST");
    expect(vehicleAvailabilityOn(periods, "2027-01-11")).toBe("AVAILABLE");
  });
});

describe("responses, keys, routes and audit actions", () => {
  it("a rate response is strict and carries its charges", () => {
    const row = {
      id: ID,
      vehicleId: ID,
      basis: "PER_DAY",
      name: "Winter local",
      routeFrom: null,
      routeTo: null,
      validFrom: "2026-12-20",
      validTo: "2027-01-05",
      days: [1, 2, 3, 4, 5, 6, 7],
      currency: "INR",
      amountMinor: "350000",
      includedKm: 250,
      extraKmMinor: "1800",
      minKmPerDay: null,
      charges: [{ type: "TOLL", basis: "AT_ACTUALS", amountMinor: null, label: null }],
      taxInclusive: false,
      status: "ACTIVE",
      supersedesId: null,
      supersededById: null,
      endReason: null,
      createdBy: { employeeId: ID, name: "Owner" },
      version: 1,
      createdAt: NOW,
    };
    expect(transportRateSchema.safeParse(row).success).toBe(true);
    expect(transportRateSchema.safeParse({ ...row, marginBps: 0 }).success).toBe(false);
  });

  it("no vehicle detail key looks commercial", () => {
    const keys = Object.keys(vehicleDetailSchema.shape);
    expect(keys.filter((k) => TRANSPORT_COMMERCIAL_KEY.test(k))).toEqual([]);
    for (const k of [
      "amountMinor",
      "extraKmMinor",
      "includedKm",
      "charges",
      "taxInclusive",
      "rates",
    ]) {
      expect(TRANSPORT_COMMERCIAL_KEY.test(k)).toBe(true);
    }
  });

  it("routes use transport.* keys; every rate route is sensitive; availability is not", () => {
    for (const r of TRANSPORT_RATES_ROUTES) {
      expect(PERMISSION_KEYS).toContain(r.permission);
      expect(r.permission.startsWith("transport.")).toBe(true);
    }
    const all = TRANSPORT_RATES_ROUTES.map((r) => `${r.method} ${r.path}`);
    for (const s of TRANSPORT_RATES_SENSITIVE_ROUTES) expect(all).toContain(s);
    expect(TRANSPORT_RATES_SENSITIVE_ROUTES.filter((s) => s.includes("availability"))).toEqual([]);
    expect(all.filter((s) => s.includes("rate")).sort()).toEqual(
      [...TRANSPORT_RATES_SENSITIVE_ROUTES].sort(),
    );
    expect(SENSITIVE_PERMISSIONS).toContain("sensitive.transport_costs");
  });

  it("audit actions exist under suppliers/transport", () => {
    for (const a of [
      "TRANSPORT_RATE_CREATED",
      "TRANSPORT_RATE_REVISED",
      "TRANSPORT_RATE_RETIRED",
      "VEHICLE_AVAILABILITY_SET",
      "VEHICLE_AVAILABILITY_REMOVED",
    ]) {
      expect(AUDIT_ACTIONS[a as keyof typeof AUDIT_ACTIONS]).toEqual({
        category: "suppliers",
        module: "transport",
      });
    }
  });
});
