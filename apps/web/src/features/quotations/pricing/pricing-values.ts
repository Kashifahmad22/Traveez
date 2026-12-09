import {
  CURRENCY_EXPONENTS,
  taxRuleCodeSchema,
  type CurrencyCode,
  type PricingLineCategory,
  type QuotationVersion,
  type SupplyModel,
} from "@ghar/contracts";
import {
  bpsToPercentInputText,
  minorToInputText,
  parseCurrencyAmount,
  parsePercentToBps,
  parseQuantity,
  parseRupeesToPaise,
} from "../money";
import type { ReplaceDraftPricingInput } from "../api/quotations-api";

/**
 * Pricing form state. Amounts are typed in the currency's major unit ("1,500.50" for INR) and converted to
 * integer minor units with string arithmetic only. Markup is a percentage (→ basis points) or a fixed rupee
 * amount (→ paise). Nothing is priced here: the server prices the request.
 */
export type MarkupKind = "percent" | "amount";

export interface PricingLineValues {
  /** Set from the line; not editable. */
  category: PricingLineCategory;
  description: string;
  quantity: string;
  currency: CurrencyCode;
  amount: string;
  markupKind: MarkupKind;
  markupValue: string;
  supplierTaxRuleCode: string;
  supplierPriceIncludesTax: boolean;
}

export interface PricingFormValues {
  supplyModel: string;
  isOverseasPackage: boolean;
  lines: PricingLineValues[];
}

export type LineField = "description" | "quantity" | "unitCost" | "markup" | "supplierTaxRuleCode";

export interface PricingFormErrors {
  quote?: string;
  lines: Partial<Record<number, Partial<Record<LineField | "line", string>>>>;
}

export type CostingVersion = Extract<QuotationVersion, { audience: "COSTING" }>;

export function pricingFormDefaults(version: CostingVersion): PricingFormValues {
  return {
    supplyModel: version.supplyModel ?? "",
    isOverseasPackage: version.isOverseasPackage,
    lines: version.lines.map((line) => {
      const input = line.pricingInput;
      const base: PricingLineValues = {
        category: line.category,
        description: line.description,
        quantity: String(line.quantity),
        currency: "INR",
        amount: "",
        markupKind: "percent",
        markupValue: "",
        supplierTaxRuleCode: "",
        supplierPriceIncludesTax: false,
      };
      if (!input) return base;
      const currency = input.unitCost.currency;
      const markup = input.markup;
      return {
        ...base,
        currency,
        amount: minorToInputText(input.unitCost.amountMinor, CURRENCY_EXPONENTS[currency]),
        markupKind: markup.kind === "bps" ? "percent" : "amount",
        markupValue:
          markup.kind === "bps"
            ? bpsToPercentInputText(markup.bps)
            : minorToInputText(markup.amountPaise, 2),
        supplierTaxRuleCode: input.supplierTaxRuleCode ?? "",
        supplierPriceIncludesTax: input.supplierPriceIncludesTax,
      };
    }),
  };
}

export type PricingBuildResult =
  { ok: true; body: ReplaceDraftPricingInput } | { ok: false; errors: PricingFormErrors };

/**
 * Builds the PUT body. Lines keep the order of the version (the server orders by sortOrder). Every line is
 * checked; all errors are returned together so the user sees them at once.
 */
export function buildPricingRequest(
  values: PricingFormValues,
  expectedVersion: number,
): PricingBuildResult {
  const errors: PricingFormErrors = { lines: {} };
  const lines: NonNullable<ReplaceDraftPricingInput["lines"]> = [];

  values.lines.forEach((line, index) => {
    const lineErrors: Partial<Record<LineField, string>> = {};
    const description = line.description.trim();
    if (description === "" || description.length > 300) {
      lineErrors.description = "Enter a description of up to 300 characters.";
    }
    const quantity = parseQuantity(line.quantity);
    if (!quantity.ok) lineErrors.quantity = quantity.message;

    const unitCost = parseCurrencyAmount(line.amount, line.currency);
    if (!unitCost.ok) lineErrors.unitCost = unitCost.message;

    let markup: { kind: "bps"; bps: number } | { kind: "amount"; amountPaise: string } | undefined;
    if (line.markupKind === "percent") {
      const bps = parsePercentToBps(line.markupValue);
      if (bps.ok) markup = { kind: "bps", bps: bps.value };
      else lineErrors.markup = bps.message;
    } else {
      const paise = parseRupeesToPaise(line.markupValue);
      if (paise.ok) markup = { kind: "amount", amountPaise: paise.value };
      else lineErrors.markup = paise.message;
    }

    const taxCode = line.supplierTaxRuleCode.trim();
    let supplierTaxRuleCode: string | null = null;
    if (taxCode !== "") {
      if (taxRuleCodeSchema.safeParse(taxCode).success) supplierTaxRuleCode = taxCode;
      else lineErrors.supplierTaxRuleCode = "Use 3 to 64 capital letters, digits or underscores.";
    }

    if (Object.keys(lineErrors).length > 0) {
      errors.lines[index] = lineErrors;
      return;
    }
    if (!quantity.ok || !unitCost.ok || !markup) return;
    lines.push({
      category: line.category,
      description,
      quantity: quantity.value,
      unitCost: { currency: line.currency, amountMinor: unitCost.value },
      supplierTaxRuleCode,
      supplierPriceIncludesTax: line.supplierPriceIncludesTax,
      markup,
    });
  });

  if (Object.keys(errors.lines).length > 0) return { ok: false, errors };
  const body: ReplaceDraftPricingInput = {
    expectedVersion,
    isOverseasPackage: values.isOverseasPackage,
    lines,
  };
  if (values.supplyModel !== "") body.supplyModel = values.supplyModel as SupplyModel;
  return { ok: true, body };
}
