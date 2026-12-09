import { describe, expect, it } from "vitest";
import { costingApprovedVersion, costingDraftVersion } from "@/test/quotation-fixtures";
import { quotationLinePricingInputSchema, replaceDraftPricingRequestSchema } from "@ghar/contracts";
import {
  buildPricingRequest,
  pricingFormDefaults,
  type CostingVersion,
  type PricingFormValues,
} from "./pricing-values";
import { at } from "@/test/at";

function draftValues(): PricingFormValues {
  return pricingFormDefaults(costingDraftVersion() as CostingVersion);
}

describe("pricingFormDefaults", () => {
  it("starts an unpriced draft with empty cost inputs and INR", () => {
    const values = draftValues();
    expect(values.lines).toHaveLength(2);
    expect(values.lines[0]).toMatchObject({
      category: "HOTEL",
      description: "Hotel stay, Goa beach resort",
      quantity: "4",
      currency: "INR",
      amount: "",
      markupKind: "percent",
      markupValue: "",
    });
  });

  it("reads back a priced line in rupees and percent", () => {
    const values = pricingFormDefaults(costingApprovedVersion() as CostingVersion);
    expect(values.lines[0]).toMatchObject({
      amount: "2500.00",
      currency: "INR",
      markupKind: "percent",
      markupValue: "20",
    });
  });
});

describe("buildPricingRequest", () => {
  it("builds the PUT body exactly from rupee input (1,500.50 → 150050, 12% → 1200 bps)", () => {
    const values = draftValues();
    values.lines[0] = {
      ...at(values.lines, 0),
      amount: "1,500.50",
      markupKind: "percent",
      markupValue: "12",
    };
    values.lines[1] = {
      ...at(values.lines, 1),
      amount: "12",
      markupKind: "amount",
      markupValue: "1,000",
      supplierTaxRuleCode: "GST_TOUR_18",
      supplierPriceIncludesTax: true,
    };
    values.supplyModel = "TOUR_PACKAGE_NO_ITC";
    values.isOverseasPackage = true;

    const result = buildPricingRequest(values, 3);
    expect(result).toEqual({
      ok: true,
      body: {
        expectedVersion: 3,
        supplyModel: "TOUR_PACKAGE_NO_ITC",
        isOverseasPackage: true,
        lines: [
          {
            category: "HOTEL",
            description: "Hotel stay, Goa beach resort",
            quantity: 4,
            unitCost: { currency: "INR", amountMinor: "150050" },
            supplierTaxRuleCode: null,
            supplierPriceIncludesTax: false,
            markup: { kind: "bps", bps: 1200 },
          },
          {
            category: "TRANSPORT",
            description: "Sedan with driver",
            quantity: 1,
            unitCost: { currency: "INR", amountMinor: "1200" },
            supplierTaxRuleCode: "GST_TOUR_18",
            supplierPriceIncludesTax: true,
            markup: { kind: "amount", amountPaise: "100000" },
          },
        ],
      },
    });
  });

  it("omits supplyModel when it is not set", () => {
    const values = draftValues();
    values.lines = values.lines.map((line) => ({ ...line, amount: "10", markupValue: "5" }));
    const result = buildPricingRequest(values, 1);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.body).not.toHaveProperty("supplyModel");
  });

  it.each([
    ["1.234", "Use at most 2 decimal places."],
    ["-5", "Enter a plain amount such as 1,500.50, without signs or letters."],
    ["1e3", "Enter a plain amount such as 1,500.50, without signs or letters."],
  ])("rejects the unit cost %j and reports it on that line only", (amount, message) => {
    const values = draftValues();
    values.lines[1] = { ...at(values.lines, 1), amount: "100", markupValue: "5" };
    values.lines[0] = { ...at(values.lines, 0), amount, markupValue: "5" };
    const result = buildPricingRequest(values, 1);
    expect(result).toMatchObject({ ok: false, errors: { lines: { 0: { unitCost: message } } } });
    if (!result.ok) expect(Object.keys(result.errors.lines)).toEqual(["0"]);
  });

  it("rejects a markup that is not a percentage with basis points or a fixed amount", () => {
    const values = draftValues();
    values.lines = values.lines.map((line) => ({ ...line, amount: "10", markupValue: "5" }));
    values.lines[0] = { ...at(values.lines, 0), markupValue: "12.345" };
    const result = buildPricingRequest(values, 1);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.lines[0]?.markup).toBeTruthy();
  });

  it("rejects a supplier tax rule code that does not match the contract", () => {
    const values = draftValues();
    values.lines = values.lines.map((line) => ({ ...line, amount: "10", markupValue: "5" }));
    values.lines[1] = { ...at(values.lines, 1), supplierTaxRuleCode: "gst 18" };
    const result = buildPricingRequest(values, 1);
    expect(result).toMatchObject({
      ok: false,
      errors: { lines: { 1: { supplierTaxRuleCode: expect.any(String) } } },
    });
  });

  it("produces bodies that the contract accepts", () => {
    const values = draftValues();
    values.lines = values.lines.map((line) => ({ ...line, amount: "10", markupValue: "5" }));
    const result = buildPricingRequest(values, 1);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(replaceDraftPricingRequestSchema.safeParse(result.body).success).toBe(true);
      for (const line of result.body.lines) {
        expect(quotationLinePricingInputSchema.safeParse(line).success).toBe(true);
      }
    }
  });
});
