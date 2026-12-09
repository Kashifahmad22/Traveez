import { describe, expect, it } from "vitest";
import { vehicleDetail } from "@/test/catalog-fixtures";
import { SUPPLIER_HOTEL } from "@/test/supplier-fixtures";
import {
  emptyVehicleFormValues,
  planVehicleCreate,
  planVehicleUpdate,
  vehicleFormValues,
  type VehicleFormValues,
} from "./vehicle-form-values";

function filled(overrides: Partial<VehicleFormValues> = {}): VehicleFormValues {
  return {
    ...emptyVehicleFormValues(),
    supplierId: SUPPLIER_HOTEL,
    name: "Toyota Innova Crysta",
    vehicleType: "MUV",
    seats: "7",
    baseCity: "Jaipur",
    ...overrides,
  };
}

describe("vehicle create plan", () => {
  it("asks for the vendor, name, type, seats and base city", () => {
    const plan = planVehicleCreate(emptyVehicleFormValues());
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.issues.map((issue) => issue.field).sort()).toEqual(
      ["baseCity", "name", "seats", "supplierId", "vehicleType"].sort(),
    );
  });

  it("turns seats and luggage into whole numbers and leaves blank optional fields out", () => {
    const plan = planVehicleCreate(
      filled({
        seats: " 7 ",
        luggageCapacity: "",
        operatingCities: "Jaipur, Ajmer",
        registrationNumber: "",
      }),
    );
    expect(plan).toEqual({
      ok: true,
      kind: "create",
      body: {
        supplierId: SUPPLIER_HOTEL,
        name: "Toyota Innova Crysta",
        vehicleType: "MUV",
        seats: 7,
        airConditioned: true,
        baseCity: "Jaipur",
        operatingCities: ["Jaipur", "Ajmer"],
      },
    });
  });

  it("rejects seats that are not a whole number, on the seats field", () => {
    const plan = planVehicleCreate(filled({ seats: "seven" }));
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.issues).toEqual([
      { field: "seats", message: "Enter the number of seats, as a whole number." },
    ]);
  });

  it("uses the contract limit for seats", () => {
    const plan = planVehicleCreate(filled({ seats: "61" }));
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.issues.map((issue) => issue.field)).toEqual(["seats"]);
  });
});

describe("vehicle update plan", () => {
  const vehicle = vehicleDetail();

  it("sends nothing when nothing changed", () => {
    expect(planVehicleUpdate(vehicleFormValues(vehicle), vehicle)).toEqual({
      ok: true,
      kind: "unchanged",
    });
  });

  it("clears luggage and registration with null, and sends the version", () => {
    const plan = planVehicleUpdate(
      { ...vehicleFormValues(vehicle), luggageCapacity: "", registrationNumber: "" },
      vehicle,
    );
    expect(plan).toEqual({
      ok: true,
      kind: "update",
      body: { expectedVersion: 2, luggageCapacity: null, registrationNumber: null },
    });
  });

  it("sends the air-conditioning switch when it changes", () => {
    const plan = planVehicleUpdate(
      { ...vehicleFormValues(vehicle), airConditioned: false },
      vehicle,
    );
    expect(plan).toEqual({
      ok: true,
      kind: "update",
      body: { expectedVersion: 2, airConditioned: false },
    });
  });

  it("reports a rule failure from the contract on its field", () => {
    const plan = planVehicleUpdate({ ...vehicleFormValues(vehicle), seats: "0" }, vehicle);
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.issues.map((issue) => issue.field)).toEqual(["seats"]);
  });
});
