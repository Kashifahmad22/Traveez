import { describe, expect, it } from "vitest";
import { AUDIT_ACTIONS } from "./admin.js";
import {
  CATALOG_ROUTES,
  SELECTION_FORBIDDEN_KEY,
  createHotelRequestSchema,
  createVehicleRequestSchema,
  hotelDetailSchema,
  hotelSelectionSchema,
  updateHotelRequestSchema,
  updateVehicleRequestSchema,
  vehicleDetailSchema,
  vehicleSelectionSchema,
} from "./catalog.js";
import { PERMISSION_KEYS } from "./permissions.js";

const ID = "0193a9f2-6c1e-7b3a-9f00-000000000001";

describe("routes", () => {
  it("hotels use hotels.*, vehicles transport.*, selection itineraries.create only", () => {
    expect(CATALOG_ROUTES).toHaveLength(16);
    for (const r of CATALOG_ROUTES) {
      expect(PERMISSION_KEYS).toContain(r.permission);
      if (r.path.startsWith("/hotels")) expect(r.permission.startsWith("hotels.")).toBe(true);
      else if (r.path.startsWith("/transport/vehicles"))
        expect(r.permission.startsWith("transport.")).toBe(true);
      else {
        expect(r.path.startsWith("/catalog/selection/")).toBe(true);
        expect(r.method).toBe("GET");
        expect(r.permission).toBe("itineraries.create");
      }
    }
  });
});

describe("requests", () => {
  it("hotel create: defaults and limits", () => {
    const r = createHotelRequestSchema.parse({ supplierId: ID, name: "Sea View", city: "Goa" });
    expect(r).toMatchObject({ country: "IN", amenities: [], mealPlans: [] });
    expect(
      createHotelRequestSchema.safeParse({
        supplierId: ID,
        name: "X",
        city: "Goa",
        checkInTime: "25:00",
      }).success,
    ).toBe(false);
    expect(
      createHotelRequestSchema.safeParse({
        supplierId: ID,
        name: "X",
        city: "Goa",
        mealPlans: ["XX"],
      }).success,
    ).toBe(false);
  });

  it("vehicle create: seats 1–60, air conditioning on by default", () => {
    const base = { supplierId: ID, name: "Innova", vehicleType: "MUV", baseCity: "Goa" };
    expect(createVehicleRequestSchema.parse({ ...base, seats: 7 }).airConditioned).toBe(true);
    expect(createVehicleRequestSchema.safeParse({ ...base, seats: 0 }).success).toBe(false);
    expect(createVehicleRequestSchema.safeParse({ ...base, seats: 61 }).success).toBe(false);
  });

  it("no cost, rate or ownership field can be sent", () => {
    for (const extra of [{ ratePaise: "100" }, { costPaise: "1" }, { ownerId: ID }]) {
      expect(
        createHotelRequestSchema.safeParse({ supplierId: ID, name: "X", city: "Goa", ...extra })
          .success,
      ).toBe(false);
    }
    expect(updateHotelRequestSchema.safeParse({ expectedVersion: 1 }).success).toBe(false);
    expect(updateVehicleRequestSchema.safeParse({ expectedVersion: 1, seats: 4 }).success).toBe(
      true,
    );
  });
});

describe("selection projections (§4.6)", () => {
  it("hotel and vehicle selection views hold no forbidden key", () => {
    for (const schema of [hotelSelectionSchema, vehicleSelectionSchema]) {
      expect(Object.keys(schema.shape).filter((k) => SELECTION_FORBIDDEN_KEY.test(k))).toEqual([]);
    }
  });

  it("are strict: a management detail does not parse as a selection view", () => {
    const hotel = {
      id: ID,
      name: "Sea View",
      starCategory: null,
      addressLine: null,
      city: "Goa",
      stateCode: null,
      country: "IN",
      checkInTime: null,
      checkOutTime: null,
      description: null,
      amenities: [],
      mealPlans: [],
    };
    expect(hotelSelectionSchema.safeParse(hotel).success).toBe(true);
    expect(hotelSelectionSchema.safeParse({ ...hotel, internalNotes: "x" }).success).toBe(false);
    expect(
      hotelSelectionSchema.safeParse({ ...hotel, supplier: { id: ID, name: "S", archived: false } })
        .success,
    ).toBe(false);
  });

  it("management views are where supplier, contacts and notes live (and selection drops them)", () => {
    for (const key of ["supplier", "internalNotes"]) {
      expect(Object.keys(hotelDetailSchema.shape)).toContain(key);
      expect(Object.keys(hotelSelectionSchema.shape)).not.toContain(key);
    }
    for (const key of ["supplier", "registrationNumber", "internalNotes"]) {
      expect(Object.keys(vehicleDetailSchema.shape)).toContain(key);
      expect(Object.keys(vehicleSelectionSchema.shape)).not.toContain(key);
    }
  });
});

describe("audit actions", () => {
  it("hotel and vehicle mutations are registered", () => {
    const registry = AUDIT_ACTIONS as Record<string, { category: string; module: string | null }>;
    for (const verb of ["CREATED", "UPDATED", "ARCHIVED", "RESTORED"]) {
      expect(registry[`HOTEL_${verb}`]).toEqual({ category: "suppliers", module: "hotels" });
      expect(registry[`VEHICLE_${verb}`]).toEqual({ category: "suppliers", module: "transport" });
    }
  });
});
