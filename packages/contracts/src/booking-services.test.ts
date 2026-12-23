import { describe, expect, it } from "vitest";
import { AUDIT_ACTIONS } from "./admin.js";
import {
  BOOKING_SERVICE_BUSINESS_RULE_CODES,
  BOOKING_SERVICE_FORBIDDEN_KEY,
  BOOKING_SERVICE_ROUTES,
  BOOKING_SERVICE_TRANSITIONS,
  bookingServiceCategoryFamily,
  bookingServiceListSchema,
  canMoveBookingService,
  changeBookingServiceStatusRequestSchema,
  createBookingServiceRequestSchema,
  servicesFromQuotationLines,
  updateBookingServiceRequestSchema,
} from "./booking-services.js";

const ID = "6f1c2a7e-8a43-4b1e-9d1f-1a2b3c4d5e6f";
const ID2 = "7a2d3b8f-9b54-4c2f-8e2a-2b3c4d5e6f70";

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

describe("BOOK-002 status lifecycle", () => {
  it("allows exactly the documented moves", () => {
    expect(BOOKING_SERVICE_TRANSITIONS).toEqual({
      PENDING: ["REQUESTED", "CANCELLED"],
      REQUESTED: ["CONFIRMED", "WAITLISTED", "FAILED", "CANCELLED"],
      WAITLISTED: ["CONFIRMED", "FAILED", "CANCELLED"],
      FAILED: ["REQUESTED", "CANCELLED"],
      CONFIRMED: ["CANCELLED"],
      CANCELLED: [],
    });
    expect(canMoveBookingService("PENDING", "CONFIRMED")).toBe(false);
    expect(canMoveBookingService("REQUESTED", "CONFIRMED")).toBe(true);
    expect(canMoveBookingService("CANCELLED", "REQUESTED")).toBe(false);
  });

  it("CONFIRMED needs a confirmation reference; FAILED and CANCELLED need a reason", () => {
    const base = { expectedVersion: 1 };
    const parse = (b: object) =>
      changeBookingServiceStatusRequestSchema.safeParse({ ...base, ...b });
    expect(parse({ status: "CONFIRMED" }).success).toBe(false);
    expect(parse({ status: "CONFIRMED", confirmationRef: "  HX-4471 " }).success).toBe(true);
    expect(
      changeBookingServiceStatusRequestSchema.parse({
        ...base,
        status: "CONFIRMED",
        confirmationRef: "  HX-4471 ",
      }).confirmationRef,
    ).toBe("HX-4471");
    expect(parse({ status: "FAILED" }).success).toBe(false);
    expect(parse({ status: "CANCELLED", reason: "no" }).success).toBe(false);
    expect(parse({ status: "CANCELLED", reason: "Customer dropped it" }).success).toBe(true);
    expect(parse({ status: "REQUESTED" }).success).toBe(true);
    expect(parse({ status: "PENDING" }).success).toBe(false);
  });
});

describe("BOOK-002 generation from the accepted version", () => {
  it("one PENDING service per supplier line in line order; the agency fee is skipped", () => {
    const out = servicesFromQuotationLines([
      { sortOrder: 2, category: "TRANSPORT", description: "Innova, 4 days", quantity: 1 },
      { sortOrder: 1, category: "HOTEL", description: "Sea View, 2 rooms × 4 nights", quantity: 8 },
      { sortOrder: 3, category: "SERVICE_FEE", description: "Service fee", quantity: 1 },
      { sortOrder: 4, category: "FLIGHT", description: "GOI–DEL", quantity: 3 },
    ]);
    expect(out).toEqual([
      { lineNo: 1, category: "HOTEL", description: "Sea View, 2 rooms × 4 nights", quantity: 8 },
      { lineNo: 2, category: "TRANSPORT", description: "Innova, 4 days", quantity: 1 },
      { lineNo: 4, category: "FLIGHT", description: "GOI–DEL", quantity: 3 },
    ]);
  });

  it("maps each service category to the supplier family that can serve it", () => {
    expect(bookingServiceCategoryFamily("HOTEL")).toBe("hotel");
    expect(bookingServiceCategoryFamily("TRANSPORT")).toBe("transport");
    for (const c of ["ACTIVITY", "FLIGHT", "OTHER"] as const)
      expect(bookingServiceCategoryFamily(c)).toBe("other");
  });
});

describe("BOOK-002 requests", () => {
  it("adds a manual service; SERVICE_FEE is not a service", () => {
    expect(
      createBookingServiceRequestSchema.parse({
        category: "ACTIVITY",
        description: " Dolphin cruise ",
        quantity: 4,
      }),
    ).toEqual({ category: "ACTIVITY", description: "Dolphin cruise", quantity: 4 });
    expect(
      createBookingServiceRequestSchema.safeParse({
        category: "SERVICE_FEE",
        description: "Fee",
        quantity: 1,
      }).success,
    ).toBe(false);
  });

  it("updates supplier, dates and notes; end on or after start; something must change", () => {
    const p = (b: object) =>
      updateBookingServiceRequestSchema.safeParse({ expectedVersion: 2, ...b }).success;
    expect(p({})).toBe(false);
    expect(p({ supplierId: ID })).toBe(true);
    expect(p({ supplierId: null })).toBe(true);
    expect(p({ serviceStart: "2027-03-10", serviceEnd: "2027-03-14" })).toBe(true);
    expect(p({ serviceStart: "2027-03-14", serviceEnd: "2027-03-10" })).toBe(false);
    expect(p({ status: "CONFIRMED" })).toBe(false);
    expect(p({ confirmationRef: "X" })).toBe(false);
  });
});

describe("BOOK-002 views", () => {
  it("carry no cost, rate, margin, price, tax or payment keys", () => {
    const keys = shapeKeys(bookingServiceListSchema);
    expect(keys.size).toBeGreaterThan(20);
    expect([...keys].filter((k) => BOOKING_SERVICE_FORBIDDEN_KEY.test(k))).toEqual([]);
    for (const k of ["supplier", "confirmationRef", "history", "allowedTransitions", "summary"])
      expect(keys.has(k), k).toBe(true);
  });

  it("parses a list with a summary", () => {
    const svc = {
      id: ID,
      lineNo: 1,
      source: "QUOTATION",
      category: "HOTEL",
      description: "Sea View",
      quantity: 8,
      status: "CONFIRMED",
      confirmationRef: "HX-4471",
      supplier: { supplierId: ID2, name: "Sea View Hotels", category: "HOTEL" },
      serviceStart: "2027-03-10",
      serviceEnd: "2027-03-14",
      notes: null,
      version: 3,
      allowedTransitions: ["CANCELLED"],
      canEdit: true,
      history: [
        {
          id: ID2,
          fromStatus: "REQUESTED",
          toStatus: "CONFIRMED",
          confirmationRef: "HX-4471",
          reason: null,
          actor: { employeeId: ID, name: "Ops" },
          at: "2026-12-23T10:00:00.000Z",
        },
      ],
      updatedAt: "2026-12-23T10:00:00.000Z",
    };
    const ok = bookingServiceListSchema.safeParse({
      bookingId: ID,
      services: [svc],
      summary: { total: 1, open: 0, confirmed: 1, waitlisted: 0, failed: 0, cancelled: 0 },
      canAdd: true,
    });
    expect(ok.success, JSON.stringify(ok.error?.issues)).toBe(true);
  });
});

describe("BOOK-002 routes, codes and audit", () => {
  it("reads need operations.view; writes operations.create / operations.edit", () => {
    expect(
      Object.fromEntries(
        BOOKING_SERVICE_ROUTES.map((r) => [`${r.method} ${r.path}`, r.permission]),
      ),
    ).toEqual({
      "GET /bookings/:id/services": "operations.view",
      "POST /bookings/:id/services": "operations.create",
      "PATCH /bookings/:id/services/:serviceId": "operations.edit",
      "POST /bookings/:id/services/:serviceId/status": "operations.edit",
    });
  });

  it("declares codes and audit actions", () => {
    expect(BOOKING_SERVICE_BUSINESS_RULE_CODES).toEqual(
      expect.arrayContaining([
        "booking_closed",
        "invalid_transition",
        "supplier_not_available",
        "supplier_category_mismatch",
        "service_cancelled",
      ]),
    );
    for (const a of [
      "BOOKING_SERVICE_ADDED",
      "BOOKING_SERVICE_UPDATED",
      "BOOKING_SERVICE_STATUS_CHANGED",
    ])
      expect(AUDIT_ACTIONS[a as keyof typeof AUDIT_ACTIONS], a).toEqual({
        category: "customers",
        module: "operations",
      });
  });
});
