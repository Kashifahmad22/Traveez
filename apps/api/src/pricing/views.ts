/**
 * Per-audience serializers for engine results (D-026). Each view is built field by field from an
 * explicit list, so internal fields are ABSENT from sales and customer views (never null, never
 * copied by a spread). Every view is validated against its strict contract schema before it leaves.
 */
import {
  type CostingPricingView,
  costingPricingViewSchema,
  type CostingWithMarginsPricingView,
  costingWithMarginsPricingViewSchema,
  type CustomerPricingView,
  customerPricingViewSchema,
  type PricingSnapshot,
  type SalesPricingView,
  salesPricingViewSchema,
  type tcsNoticeSchema,
} from "@ghar/contracts";
import type { z } from "zod";
import { toMinorString } from "@ghar/money";
import { type EngineResult, fxRateText, type LineResult, type TaxComponent } from "./engine";

export type TcsNotice = z.infer<typeof tcsNoticeSchema>;

const s = (v: bigint) => toMinorString(v);
const n = (v: bigint | null) => (v === null ? null : Number(v));

function tax(t: TaxComponent) {
  return {
    component: t.component,
    ruleCode: t.ruleCode,
    rateBps: t.rateBps,
    taxablePaise: s(t.taxablePaise),
    amountPaise: s(t.amountPaise),
  };
}

function customerLine(l: LineResult) {
  return {
    id: l.id,
    category: l.category,
    description: l.description,
    quantity: l.quantity,
    sellExTaxPaise: s(l.sellExTaxPaise),
    customerTax: l.customerTax.map(tax),
    customerTaxPaise: s(l.customerTaxPaise),
    totalPaise: s(l.totalPaise),
  };
}

function salesLine(l: LineResult) {
  return {
    ...customerLine(l),
    listPricePaise: s(l.listPricePaise),
    lineDiscountPaise: s(l.lineDiscountPaise),
    quoteDiscountPaise: s(l.quoteDiscountPaise),
  };
}

function costingLine(l: LineResult) {
  return {
    ...salesLine(l),
    costCurrency: l.costCurrency,
    unitCostMinor: s(l.unitCostMinor),
    costMinor: s(l.costMinor),
    fx:
      l.fx === null
        ? null
        : {
            currency: l.fx.currency,
            rateToInr: fxRateText(l.fx),
            rateDate: l.fx.rateDate,
            source: l.fx.source,
            bufferBps: l.fx.bufferBps,
          },
    supplierTaxRuleCode: l.supplierTaxRuleCode,
    netCostPaise: s(l.netCostPaise),
    supplierTaxPaise: s(l.supplierTaxPaise),
    creditableSupplierTaxPaise: s(l.creditableSupplierTaxPaise),
    nonCreditableSupplierTaxPaise: s(l.nonCreditableSupplierTaxPaise),
    landedCostPaise: s(l.landedCostPaise),
  };
}

function marginFields(x: {
  markupPaise: bigint;
  markupBps: bigint | null;
  marginPaise: bigint;
  marginBps: bigint | null;
}) {
  return {
    markupPaise: s(x.markupPaise),
    markupBps: n(x.markupBps),
    marginPaise: s(x.marginPaise),
    marginBps: n(x.marginBps),
  };
}

function customerTotals(r: EngineResult) {
  return {
    sellExTaxPaise: s(r.totals.sellExTaxPaise),
    customerTaxPaise: s(r.totals.customerTaxPaise),
    grandTotalPaise: s(r.totals.grandTotalPaise),
  };
}
function salesTotals(r: EngineResult) {
  return {
    ...customerTotals(r),
    listPricePaise: s(r.totals.listPricePaise),
    discountPaise: s(r.totals.discountPaise),
  };
}
function costingTotals(r: EngineResult) {
  return {
    ...salesTotals(r),
    netCostPaise: s(r.totals.netCostPaise),
    supplierTaxPaise: s(r.totals.supplierTaxPaise),
    creditableSupplierTaxPaise: s(r.totals.creditableSupplierTaxPaise),
    nonCreditableSupplierTaxPaise: s(r.totals.nonCreditableSupplierTaxPaise),
    landedCostPaise: s(r.totals.landedCostPaise),
  };
}

export function toCustomerView(
  r: EngineResult,
  tcs: TcsNotice,
  estimate: boolean,
): CustomerPricingView {
  return customerPricingViewSchema.parse({
    lines: r.lines.map(customerLine),
    taxSummary: r.taxSummary.map(tax),
    totals: customerTotals(r),
    tcs,
    estimate,
  });
}

export function toSalesView(r: EngineResult, tcs: TcsNotice, estimate: boolean): SalesPricingView {
  return salesPricingViewSchema.parse({
    lines: r.lines.map(salesLine),
    taxSummary: r.taxSummary.map(tax),
    totals: salesTotals(r),
    tcs,
    estimate,
  });
}

function costingBase(r: EngineResult, tcs: TcsNotice, snapshot: PricingSnapshot) {
  return {
    taxSummary: r.taxSummary.map(tax),
    tcs,
    estimate: snapshot.estimate,
    warnings: [
      ...(snapshot.estimate
        ? [{ code: "ESTIMATE_RULES_NOT_APPROVED" as const, lineId: null }]
        : []),
      ...r.warnings,
    ],
    target:
      r.target === null
        ? null
        : {
            requestedGrandTotalPaise: s(r.target.requested),
            achievedGrandTotalPaise: s(r.target.achieved),
            differencePaise: s(r.target.requested - r.target.achieved),
          },
    snapshot,
  };
}

/** Costing view WITHOUT markup and margin (caller lacks sensitive.margins). */
export function toCostingView(
  r: EngineResult,
  tcs: TcsNotice,
  snapshot: PricingSnapshot,
): CostingPricingView {
  const base = costingBase(r, tcs, snapshot);
  // Without sensitive.margins, the warning that reveals selling below cost is withheld too.
  base.warnings = base.warnings.filter((w) => w.code !== "SELLING_BELOW_COST");
  return costingPricingViewSchema.parse({
    ...base,
    lines: r.lines.map(costingLine),
    totals: costingTotals(r),
  });
}

/** Costing view with markup and margin (caller holds sensitive.margins). */
export function toCostingWithMarginsView(
  r: EngineResult,
  tcs: TcsNotice,
  snapshot: PricingSnapshot,
): CostingWithMarginsPricingView {
  return costingWithMarginsPricingViewSchema.parse({
    ...costingBase(r, tcs, snapshot),
    lines: r.lines.map((l) => ({ ...costingLine(l), ...marginFields(l) })),
    totals: { ...costingTotals(r), ...marginFields(r.totals) },
  });
}
