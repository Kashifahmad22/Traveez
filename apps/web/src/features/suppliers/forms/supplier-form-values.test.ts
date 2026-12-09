import { describe, expect, it } from "vitest";
import { supplierDetail } from "@/test/supplier-fixtures";
import {
  emptySupplierFormValues,
  planCreate,
  planUpdate,
  stateFromGstin,
  supplierFormValues,
  toFormPath,
  type SupplierFormValues,
} from "./supplier-form-values";

/** A complete hotel form: registered, GSTIN and registered state filled. */
function hotelValues(overrides: Partial<SupplierFormValues> = {}): SupplierFormValues {
  return {
    ...emptySupplierFormValues("hotel"),
    name: "Sea View Resort",
    phone: "+919876543210",
    city: "Goa",
    stateCode: "30",
    gstStatus: "REGISTERED",
    gstin: "07AABCU9603R1ZX",
    gstStateCode: "07",
    ...overrides,
  };
}

describe("supplier form: create", () => {
  it("fixes the hotel category and posts a registered supplier with its GST fields", () => {
    const plan = planCreate(hotelValues(), "hotel");
    expect(plan).toMatchObject({
      ok: true,
      kind: "create",
      body: {
        category: "HOTEL",
        name: "Sea View Resort",
        phone: "+919876543210",
        gstStatus: "REGISTERED",
        gstin: "07AABCU9603R1ZX",
        gstStateCode: "07",
        stateCode: "30",
        country: "IN",
      },
    });
  });

  it("requires a GSTIN and a registered state for a registered supplier", () => {
    const plan = planCreate(hotelValues({ gstin: "", gstStateCode: "" }), "hotel");
    expect(plan).toMatchObject({ ok: false });
    if (plan.ok) return;
    expect(plan.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "gstin", message: "Required for a registered supplier" }),
        expect.objectContaining({
          path: "gstStateCode",
          message: "Required for a registered supplier",
        }),
      ]),
    );
  });

  it("rejects a registered state that differs from the GSTIN's first two digits", () => {
    const plan = planCreate(hotelValues({ gstStateCode: "27" }), "hotel");
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.issues).toContainEqual({ path: "gstStateCode", message: "Must match the GSTIN" });
  });

  it("drops GST values left in hidden fields when the supplier is not registered", () => {
    const plan = planCreate(
      hotelValues({ gstStatus: "UNKNOWN", gstin: "07AABCU9603R1ZX", gstStateCode: "07" }),
      "hotel",
    );
    expect(plan.ok).toBe(true);
    if (!plan.ok || plan.kind !== "create") return;
    expect(plan.body.gstin).toBeUndefined();
    expect(plan.body.gstStateCode).toBeUndefined();
  });

  it("creates an unregistered supplier without GST fields", () => {
    const plan = planCreate(
      hotelValues({ gstStatus: "UNKNOWN", gstin: "", gstStateCode: "" }),
      "hotel",
    );
    expect(plan.ok).toBe(true);
    if (!plan.ok || plan.kind !== "create") return;
    expect(plan.body.gstin).toBeUndefined();
    expect(plan.body.gstStateCode).toBeUndefined();
    expect(plan.body.gstStatus).toBe("UNKNOWN");
  });

  it("refuses a category outside the family", () => {
    const plan = planCreate(
      { ...emptySupplierFormValues("other"), name: "Desert Safari", category: "HOTEL" },
      "other",
    );
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.issues).toEqual([
      { path: "category", message: "Choose a category from this list." },
    ]);
  });

  it("asks for a name", () => {
    const plan = planCreate(hotelValues({ name: "   " }), "hotel");
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    expect(plan.issues).toContainEqual({ path: "name", message: "Enter the supplier's name." });
  });
});

describe("supplier form: edit diff", () => {
  const stored = supplierDetail({ version: 3 });

  it("sends only the changed field with expectedVersion", () => {
    const plan = planUpdate({ ...supplierFormValues(stored), city: "Panaji" }, stored);
    expect(plan).toEqual({
      ok: true,
      kind: "update",
      body: { expectedVersion: 3, city: "Panaji" },
      gstChanged: false,
    });
  });

  it("sends null to clear an optional field", () => {
    const plan = planUpdate({ ...supplierFormValues(stored), email: "" }, stored);
    expect(plan).toMatchObject({
      ok: true,
      kind: "update",
      body: { expectedVersion: 3, email: null },
    });
  });

  it("sends nothing when no field changed", () => {
    expect(planUpdate(supplierFormValues(stored), stored)).toEqual({ ok: true, kind: "unchanged" });
  });

  it("flags a GST change, and clears the GSTIN when the status leaves REGISTERED", () => {
    const plan = planUpdate({ ...supplierFormValues(stored), gstStatus: "UNKNOWN" }, stored);
    expect(plan).toEqual({
      ok: true,
      kind: "update",
      body: { expectedVersion: 3, gstStatus: "UNKNOWN", gstin: null, gstStateCode: null },
      gstChanged: true,
    });
  });

  it("flags a changed GSTIN as a GST change", () => {
    const plan = planUpdate(
      { ...supplierFormValues(stored), gstin: "27AABCU9603R1ZX", gstStateCode: "27" },
      stored,
    );
    expect(plan).toMatchObject({
      ok: true,
      kind: "update",
      gstChanged: true,
      body: { expectedVersion: 3, gstin: "27AABCU9603R1ZX", gstStateCode: "27" },
    });
  });

  it("does not send a category, which is not editable", () => {
    const plan = planUpdate({ ...supplierFormValues(stored), category: "DMC" }, stored);
    expect(plan).toEqual({ ok: true, kind: "unchanged" });
  });

  it("runs the GST rules on the whole form before it sends anything", () => {
    const plan = planUpdate({ ...supplierFormValues(stored), gstStateCode: "27" }, stored);
    expect(plan.ok).toBe(false);
  });
});

describe("supplier form helpers", () => {
  it("pre-fills the registered state from the GSTIN's first two digits", () => {
    expect(stateFromGstin("29AABCU9603R1ZX")).toBe("29");
    expect(stateFromGstin("2")).toBeUndefined();
  });

  it("maps server paths that are not form fields to the form level", () => {
    expect(toFormPath("gstStateCode")).toBe("gstStateCode");
    expect(toFormPath("somethingElse")).toBe("form");
  });
});
