import { describe, expect, it } from "vitest";
import {
  approveTaxRuleRequestSchema,
  createGstRegistrationRequestSchema,
  createExchangeRateRequestSchema,
  createTaxRuleRequestSchema,
  customerPricingViewSchema,
  PRICING_INTERNAL_KEY_PATTERN,
  pricingPreviewRequestSchema,
  salesPricingViewSchema,
  updateFinancialSettingsRequestSchema,
  financialSettingsSchema,
  financialSettingsWithMarginsSchema,
} from "./index.js";

const rule = {
  code: "GST_TOUR_PKG_NO_ITC",
  name: "Tour package, no ITC",
  taxType: "GST",
  side: "CUSTOMER",
  supplyModels: ["TOUR_PACKAGE_NO_ITC"],
  categories: ["HOTEL", "TRANSPORT"],
  sac: "998552",
  rateBps: 500,
  itcPolicy: "NONE",
  valuationMethod: "FULL_VALUE",
  posMethod: "RECIPIENT_LOCATION",
  conditions: {},
  effectiveFrom: "2025-09-22",
  effectiveTo: null,
  notificationRef: null,
  reason: "Seed for CA review",
};

const line = {
  id: "l1",
  category: "HOTEL",
  quantity: 4,
  unitCost: { currency: "INR", amountMinor: "600000" },
  markup: { kind: "bps", bps: 1500 },
};

/** Collects every key name a Zod object schema can produce, recursively. */
function shapeKeys(schema: unknown, out: string[] = []): string[] {
  const def = (schema as { def?: Record<string, unknown> }).def ?? {};
  const shape = (def as { shape?: Record<string, unknown> }).shape;
  if (shape) {
    for (const [k, v] of Object.entries(shape)) {
      out.push(k);
      shapeKeys(v, out);
    }
  }
  for (const key of ["element", "innerType", "in", "out"]) {
    const inner = (def as Record<string, unknown>)[key];
    if (inner) shapeKeys(inner, out);
  }
  return out;
}

describe("tax rule contract", () => {
  it("accepts a customer GST rule and rejects incomplete ones", () => {
    expect(createTaxRuleRequestSchema.safeParse(rule).success).toBe(true);
    for (const bad of [
      { ...rule, supplyModels: [] },
      { ...rule, categories: [] },
      { ...rule, posMethod: null },
      { ...rule, effectiveTo: "2025-01-01" },
      { ...rule, rateBps: 10_001 },
      { ...rule, rateBps: 5.5 },
      { ...rule, code: "gst" },
      { ...rule, conditions: { tariffSlabs: [{ upToPaise: null, rateBps: 500 }] } },
      { ...rule, valuationMethod: "DEEMED_VALUE" },
      { ...rule, taxType: "TCS" },
    ])
      expect(createTaxRuleRequestSchema.safeParse(bad).success).toBe(false);
  });

  it("validates tariff slabs: increasing bounds, only the last unbounded", () => {
    const slab = (s: unknown) =>
      createTaxRuleRequestSchema.safeParse({
        ...rule,
        valuationMethod: "TARIFF_SLAB",
        conditions: { tariffSlabs: s },
      }).success;
    expect(
      slab([
        { upToPaise: "100000", rateBps: 0 },
        { upToPaise: "750000", rateBps: 500 },
        { upToPaise: null, rateBps: 1800 },
      ]),
    ).toBe(true);
    expect(slab([{ upToPaise: "750000", rateBps: 500 }])).toBe(false);
    expect(
      slab([
        { upToPaise: null, rateBps: 500 },
        { upToPaise: null, rateBps: 1800 },
      ]),
    ).toBe(false);
    expect(
      slab([
        { upToPaise: "750000", rateBps: 500 },
        { upToPaise: "750000", rateBps: 600 },
        { upToPaise: null, rateBps: 1800 },
      ]),
    ).toBe(false);
  });

  it("CA approval needs the CA's identity and a reference", () => {
    const ok = {
      caName: "A. Sharma",
      caMembershipNumber: "123456",
      caApprovalDate: "2026-12-01",
      caApprovalReference: "Email 1 Dec 2026",
    };
    expect(approveTaxRuleRequestSchema.parse(ok)).toMatchObject({ caFirmName: null, note: null });
    expect(approveTaxRuleRequestSchema.safeParse({ ...ok, caName: "" }).success).toBe(false);
    expect(approveTaxRuleRequestSchema.safeParse({ ...ok, verified: true }).success).toBe(false);
  });
});

describe("exchange rates and registrations", () => {
  it("rates are positive decimal strings for foreign currencies only", () => {
    const r = { currency: "THB", rateToInr: "2.45", rateDate: "2026-12-01", source: "MANUAL" };
    expect(createExchangeRateRequestSchema.safeParse(r).success).toBe(true);
    expect(createExchangeRateRequestSchema.safeParse({ ...r, currency: "INR" }).success).toBe(
      false,
    );
    expect(createExchangeRateRequestSchema.safeParse({ ...r, rateToInr: 2.45 }).success).toBe(
      false,
    );
    expect(createExchangeRateRequestSchema.safeParse({ ...r, source: "PROVIDER" }).success).toBe(
      false,
    );
  });

  it("GSTIN must match its state code; unregistered has none", () => {
    const g = {
      gstin: "07ABCDE1234F1Z5",
      stateCode: "07",
      registrationType: "REGULAR",
      effectiveFrom: "2026-04-01",
      reason: "Primary registration",
    };
    expect(createGstRegistrationRequestSchema.safeParse(g).success).toBe(true);
    expect(createGstRegistrationRequestSchema.safeParse({ ...g, stateCode: "29" }).success).toBe(
      false,
    );
    expect(createGstRegistrationRequestSchema.safeParse({ ...g, gstin: null }).success).toBe(false);
    expect(
      createGstRegistrationRequestSchema.safeParse({
        ...g,
        gstin: null,
        registrationType: "UNREGISTERED",
      }).success,
    ).toBe(true);
  });
});

describe("pricing preview request", () => {
  const req = { quoteDate: "2026-12-06", lines: [line] };

  it("applies defaults and accepts integer-string money only", () => {
    const p = pricingPreviewRequestSchema.parse(req);
    expect(p.fx).toEqual({ mode: "LATEST_ON_DATE" });
    expect(p.lines[0]?.supplierPriceIncludesTax).toBe(false);
    for (const amountMinor of ["600000.5", "-1", 600000, "1e5", "99999999999999999999"])
      expect(
        pricingPreviewRequestSchema.safeParse({
          ...req,
          lines: [{ ...line, unitCost: { currency: "INR", amountMinor } }],
        }).success,
      ).toBe(false);
  });

  it("rejects duplicate line ids, target + discount, GSTIN/state mismatch, unknown keys", () => {
    for (const bad of [
      { ...req, lines: [line, line] },
      { ...req, targetGrandTotalPaise: "5000000", quoteDiscount: { kind: "bps", bps: 100 } },
      { ...req, customer: { stateCode: "29", gstin: "07ABCDE1234F1Z5" } },
      { ...req, lines: [{ ...line, costPaise: "1" }] },
      { ...req, lines: [{ ...line, quantity: 0 }] },
      { ...req, lines: [{ ...line, unitCost: { currency: "XYZ", amountMinor: "1" } }] },
    ])
      expect(pricingPreviewRequestSchema.safeParse(bad).success).toBe(false);
  });
});

describe("audience separation (D-026)", () => {
  it("sales and customer schemas declare no internal cost, supplier, markup or margin field", () => {
    for (const schema of [salesPricingViewSchema, customerPricingViewSchema]) {
      const keys = shapeKeys(schema);
      expect(keys.length).toBeGreaterThan(15);
      expect(keys.filter((k) => PRICING_INTERNAL_KEY_PATTERN.test(k))).toEqual([]);
    }
  });

  it("a sales payload carrying a cost field is rejected, not passed through", () => {
    const base = {
      lines: [],
      taxSummary: [],
      totals: {
        sellExTaxPaise: "0",
        customerTaxPaise: "0",
        grandTotalPaise: "0",
        listPricePaise: "0",
        discountPaise: "0",
      },
      tcs: { status: "NOT_APPLICABLE", ruleCode: null, rateBps: null },
      estimate: true,
    };
    expect(salesPricingViewSchema.safeParse(base).success).toBe(true);
    expect(
      salesPricingViewSchema.safeParse({
        ...base,
        totals: { ...base.totals, landedCostPaise: "1" },
      }).success,
    ).toBe(false);
  });
});

describe("financial settings: self-approval (QUO-003, D-088)", () => {
  const base = {
    defaultSupplyModel: null,
    fxBufferBps: 0,
    taxPresentation: "SEPARATE_TAX_LINES",
    allowForeignQuoteCurrency: false,
    tcsEnabled: true,
    invoiceRoundOff: "NONE",
    expectedVersion: 0,
    reason: "Turn off self-approval for the pilot",
  };

  it("an update must state forbidSelfApproval explicitly", () => {
    expect(updateFinancialSettingsRequestSchema.safeParse(base).success).toBe(false);
    expect(
      updateFinancialSettingsRequestSchema.safeParse({ ...base, forbidSelfApproval: false })
        .success,
    ).toBe(true);
  });

  it("the settings views carry forbidSelfApproval, with or without the margin floor", () => {
    const view = {
      defaultSupplyModel: null,
      fxBufferBps: 0,
      taxPresentation: "SEPARATE_TAX_LINES",
      allowForeignQuoteCurrency: false,
      tcsEnabled: true,
      invoiceRoundOff: "NONE",
      forbidSelfApproval: true,
      productionInvoicingEnabled: false,
      version: 1,
      updatedAt: "2026-12-22T10:00:00.000Z",
    };
    expect(financialSettingsSchema.parse(view).forbidSelfApproval).toBe(true);
    expect(
      financialSettingsWithMarginsSchema.parse({ ...view, marginFloorBps: 1500 })
        .forbidSelfApproval,
    ).toBe(true);
    expect(
      financialSettingsSchema.safeParse({ ...view, forbidSelfApproval: undefined }).success,
    ).toBe(false);
  });
});
