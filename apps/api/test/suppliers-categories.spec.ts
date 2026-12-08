/**
 * SUP-1-BE: the supplier category constants of access-core must agree with the contract
 * (packages/contracts/src/suppliers.ts). access-core is the older home of these constants (CRM-era
 * code); this test keeps the two in step without refactoring the callers.
 */
import {
  PERMISSION_KEYS,
  SUPPLIER_CATEGORIES as CONTRACT_CATEGORIES,
  SUPPLIER_FAMILIES,
  SUPPLIER_FAMILY_CATEGORIES,
  SUPPLIER_FAMILY_MODULE,
  SUPPLIER_ROUTES,
  supplierFamilyOf,
} from "@ghar/contracts";
import { describe, expect, it } from "vitest";
import {
  SUPPLIER_CATEGORIES as CORE_CATEGORIES,
  supplierModule,
  type SupplierCategory,
} from "../src/access/access-core";

describe("supplier categories agree between access-core and the contract", () => {
  it("lists the same eight categories in the same order", () => {
    expect([...CORE_CATEGORIES]).toEqual([...CONTRACT_CATEGORIES]);
  });

  it("maps every category to the module the contract's family maps it to", () => {
    for (const c of CONTRACT_CATEGORIES) {
      const core: SupplierCategory = c;
      expect(supplierModule(core), c).toBe(SUPPLIER_FAMILY_MODULE[supplierFamilyOf(c)]);
    }
  });

  it("maps HOTEL to hotels, TRANSPORT to transport, everything else to suppliers", () => {
    expect(supplierModule("HOTEL")).toBe("hotels");
    expect(supplierModule("TRANSPORT")).toBe("transport");
    for (const c of ["ACTIVITY", "DMC", "GUIDE", "VISA", "INSURANCE", "OTHER"] as const) {
      expect(supplierModule(c), c).toBe("suppliers");
    }
  });
});

describe("supplier families partition the categories", () => {
  it("every category belongs to exactly one family", () => {
    const flat = SUPPLIER_FAMILIES.flatMap((f) => [...SUPPLIER_FAMILY_CATEGORIES[f]]);
    expect([...flat].sort()).toEqual([...CONTRACT_CATEGORIES].sort());
  });
});

describe("SUPPLIER_ROUTES", () => {
  it("has 21 routes (7 per family) and only permission keys from the registry", () => {
    expect(SUPPLIER_ROUTES).toHaveLength(21);
    for (const r of SUPPLIER_ROUTES) {
      expect(PERMISSION_KEYS as readonly string[], `${r.method} ${r.path}`).toContain(r.permission);
    }
  });

  it("is unique by method and path", () => {
    const keys = SUPPLIER_ROUTES.map((r) => `${r.method} ${r.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
