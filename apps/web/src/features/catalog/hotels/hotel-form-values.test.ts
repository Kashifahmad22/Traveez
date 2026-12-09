import { describe, expect, it } from "vitest";
import { hotelDetail } from "@/test/catalog-fixtures";
import { SUPPLIER_HOTEL } from "@/test/supplier-fixtures";
import {
  emptyHotelFormValues,
  hotelFormValues,
  planHotelCreate,
  planHotelUpdate,
  type HotelFormValues,
} from "./hotel-form-values";

function filled(overrides: Partial<HotelFormValues> = {}): HotelFormValues {
  return {
    ...emptyHotelFormValues(),
    supplierId: SUPPLIER_HOTEL,
    name: "  Sea View Resort  ",
    city: "Goa",
    ...overrides,
  };
}

describe("hotel create plan", () => {
  it("asks for the supplier, name and city before anything is sent", () => {
    const plan = planHotelCreate(emptyHotelFormValues());
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.issues).toEqual(
      expect.arrayContaining([
        { field: "supplierId", message: "Choose a supplier." },
        { field: "name", message: "Enter the hotel name." },
        { field: "city", message: "Enter the city." },
      ]),
    );
  });

  it("builds a trimmed body, leaves blank optional fields out, and splits amenities", () => {
    const plan = planHotelCreate(
      filled({
        amenities: "Pool,  Wi-Fi\nSpa,",
        mealPlans: ["CP"],
        starCategory: "FIVE_STAR",
        addressLine: "   ",
        contactEmail: "",
      }),
    );
    expect(plan).toEqual({
      ok: true,
      kind: "create",
      body: {
        supplierId: SUPPLIER_HOTEL,
        name: "Sea View Resort",
        city: "Goa",
        country: "IN",
        starCategory: "FIVE_STAR",
        amenities: ["Pool", "Wi-Fi", "Spa"],
        mealPlans: ["CP"],
      },
    });
  });

  it("maps a contract rule to the field it belongs to", () => {
    const plan = planHotelCreate(filled({ checkInTime: "25:00" }));
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.issues).toEqual([{ field: "checkInTime", message: "Use HH:MM, e.g. 14:00" }]);
  });

  it("rejects a two-letter country code the contract does not accept", () => {
    const plan = planHotelCreate(filled({ country: "india" }));
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.issues.map((issue) => issue.field)).toEqual(["country"]);
  });
});

describe("hotel update plan", () => {
  const hotel = hotelDetail();

  it("sends nothing when nothing changed", () => {
    expect(planHotelUpdate(hotelFormValues(hotel), hotel)).toEqual({ ok: true, kind: "unchanged" });
  });

  it("sends only the changed field with the version the form opened with", () => {
    const plan = planHotelUpdate({ ...hotelFormValues(hotel), name: "Sea View Grand" }, hotel);
    expect(plan).toEqual({
      ok: true,
      kind: "update",
      body: { expectedVersion: 3, name: "Sea View Grand" },
    });
  });

  it("clears a nullable field with null, and an emptied list with an empty array", () => {
    const plan = planHotelUpdate(
      {
        ...hotelFormValues(hotel),
        starCategory: "",
        description: " ",
        amenities: "",
        mealPlans: [],
      },
      hotel,
    );
    expect(plan).toEqual({
      ok: true,
      kind: "update",
      body: {
        expectedVersion: 3,
        starCategory: null,
        description: null,
        amenities: [],
        mealPlans: [],
      },
    });
  });

  it("does not send an emptied country, which the contract cannot clear", () => {
    const plan = planHotelUpdate({ ...hotelFormValues(hotel), country: "" }, hotel);
    expect(plan).toEqual({ ok: true, kind: "unchanged" });
  });

  it("sends the new supplier link when the supplier changes", () => {
    const other = "01970000-0000-7000-8000-00000000beef";
    const plan = planHotelUpdate({ ...hotelFormValues(hotel), supplierId: other }, hotel);
    expect(plan).toMatchObject({ ok: true, kind: "update", body: { supplierId: other } });
  });

  it("reports an invalid contact email on its field", () => {
    const plan = planHotelUpdate(
      { ...hotelFormValues(hotel), contactEmail: "not-an-email" },
      hotel,
    );
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.issues.map((issue) => issue.field)).toEqual(["contactEmail"]);
  });
});
