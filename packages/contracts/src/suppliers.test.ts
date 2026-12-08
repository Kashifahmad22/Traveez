import { describe, expect, it } from "vitest";
import { AUDIT_ACTIONS, AUDIT_CATEGORIES } from "./admin.js";
import { PERMISSION_KEYS } from "./permissions.js";
import {
  SUPPLIER_CATEGORIES,
  SUPPLIER_FAMILIES,
  SUPPLIER_FAMILY_BASE,
  SUPPLIER_FAMILY_CATEGORIES,
  SUPPLIER_FAMILY_MODULE,
  SUPPLIER_ROUTES,
  createSupplierRequestSchema,
  supplierDetailSchema,
  supplierFamilyOf,
  supplierGstVerificationRequestSchema,
  supplierListQuerySchema,
  supplierSummarySchema,
  supplierTaxIssues,
  updateSupplierRequestSchema,
} from "./suppliers.js";

const ID = "0193a9f2-6c1e-7b3a-9f00-000000000001";
const GSTIN = "29ABCDE1234F1Z5";

describe("supplier families (D-027)", () => {
  it("every category belongs to exactly one family, and the family maps back to it", () => {
    const all = SUPPLIER_FAMILIES.flatMap((f) => [...SUPPLIER_FAMILY_CATEGORIES[f]]);
    expect([...all].sort()).toEqual([...SUPPLIER_CATEGORIES].sort());
    for (const f of SUPPLIER_FAMILIES) {
      for (const c of SUPPLIER_FAMILY_CATEGORIES[f]) expect(supplierFamilyOf(c)).toBe(f);
    }
  });

  it("hotel, transport and other suppliers sit under hotels, transport and suppliers", () => {
    expect(SUPPLIER_FAMILY_MODULE).toEqual({
      hotel: "hotels",
      transport: "transport",
      other: "suppliers",
    });
  });

  it("each family's routes use only its own module's keys, all of them registered", () => {
    expect(SUPPLIER_ROUTES).toHaveLength(21);
    for (const r of SUPPLIER_ROUTES) {
      expect(PERMISSION_KEYS).toContain(r.permission);
      const family = SUPPLIER_FAMILIES.find((f) => r.path.startsWith(SUPPLIER_FAMILY_BASE[f]));
      if (family === undefined) throw new Error(`No family for ${r.path}`);
      expect(r.permission.startsWith(`${SUPPLIER_FAMILY_MODULE[family]}.`)).toBe(true);
    }
    const keys = SUPPLIER_ROUTES.map((r) => `${r.method} ${r.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("create and update requests", () => {
  it("applies defaults: India, GST status UNKNOWN", () => {
    const r = createSupplierRequestSchema.parse({ category: "HOTEL", name: "Sea View Resort" });
    expect(r.country).toBe("IN");
    expect(r.gstStatus).toBe("UNKNOWN");
  });

  it("a registered supplier needs a GSTIN and a registered state that matches it", () => {
    expect(
      createSupplierRequestSchema.safeParse({
        category: "TRANSPORT",
        name: "Hill Cabs",
        gstStatus: "REGISTERED",
        gstin: GSTIN,
        gstStateCode: "29",
      }).success,
    ).toBe(true);
    for (const bad of [
      { gstStatus: "REGISTERED" },
      { gstStatus: "REGISTERED", gstin: GSTIN },
      { gstStatus: "REGISTERED", gstin: GSTIN, gstStateCode: "32" },
      { gstStatus: "UNREGISTERED", gstin: GSTIN },
      { gstStatus: "UNKNOWN", gstStateCode: "29" },
      { gstStatus: "REGISTERED", gstin: GSTIN, gstStateCode: "29", country: "AE" },
    ]) {
      expect(
        createSupplierRequestSchema.safeParse({ category: "DMC", name: "X", ...bad }).success,
      ).toBe(false);
    }
  });

  it("the location state is independent of the registered state", () => {
    const r = createSupplierRequestSchema.parse({
      category: "HOTEL",
      name: "Goa Beach Hotel",
      stateCode: "30",
      gstStatus: "REGISTERED",
      gstin: GSTIN,
      gstStateCode: "29",
    });
    expect(r.stateCode).toBe("30");
    expect(r.gstStateCode).toBe("29");
  });

  it("the server re-checks merged values with supplierTaxIssues", () => {
    expect(
      supplierTaxIssues({ gstStatus: "REGISTERED", gstin: GSTIN, gstStateCode: "29" }),
    ).toEqual([]);
    expect(supplierTaxIssues({ gstStatus: "UNREGISTERED", gstin: GSTIN })).toHaveLength(1);
  });

  it("rejects unknown fields (no cost, rate or verification fields can be sent)", () => {
    for (const extra of [{ costPaise: "100" }, { gstVerification: "VERIFIED" }, { ownerId: ID }]) {
      expect(
        createSupplierRequestSchema.safeParse({ category: "OTHER", name: "X", ...extra }).success,
      ).toBe(false);
    }
    expect(
      updateSupplierRequestSchema.safeParse({ expectedVersion: 1, category: "HOTEL" }).success,
    ).toBe(false);
  });

  it("an update needs a change besides expectedVersion", () => {
    expect(updateSupplierRequestSchema.safeParse({ expectedVersion: 1 }).success).toBe(false);
    expect(updateSupplierRequestSchema.safeParse({ expectedVersion: 1, email: null }).success).toBe(
      true,
    );
  });

  it("GST verification needs a reason", () => {
    expect(
      supplierGstVerificationRequestSchema.safeParse({ expectedVersion: 1, verified: true })
        .success,
    ).toBe(false);
    expect(
      supplierGstVerificationRequestSchema.safeParse({
        expectedVersion: 1,
        verified: true,
        reason: "Checked on the GST portal",
      }).success,
    ).toBe(true);
  });
});

describe("views", () => {
  const FORBIDDEN =
    /cost|rate|margin|markup|profit|payment|bank|account|ifsc|upi|price|commission/i;

  it("summary and detail carry no cost, rate, margin, bank or payment field", () => {
    for (const schema of [supplierSummarySchema, supplierDetailSchema]) {
      expect(Object.keys(schema.shape).filter((k) => FORBIDDEN.test(k))).toEqual([]);
    }
  });

  it("list query defaults and archived flag", () => {
    const q = supplierListQuerySchema.parse({});
    expect(q).toMatchObject({ page: 1, includeArchived: false, sort: "name" });
    expect(supplierListQuerySchema.parse({ includeArchived: "true" }).includeArchived).toBe(true);
  });
});

describe("supplier audit actions", () => {
  it("are registered under the suppliers category", () => {
    expect(AUDIT_CATEGORIES).toContain("suppliers");
    const registry = AUDIT_ACTIONS as Record<string, { category: string; module: string | null }>;
    for (const action of [
      "SUPPLIER_CREATED",
      "SUPPLIER_UPDATED",
      "SUPPLIER_ARCHIVED",
      "SUPPLIER_RESTORED",
      "SUPPLIER_GST_VERIFIED",
      "SUPPLIER_GST_UNVERIFIED",
    ]) {
      expect(registry[action]).toEqual({ category: "suppliers", module: "suppliers" });
    }
  });
});
