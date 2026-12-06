/**
 * Per-audience serializers for engine results (D-026). Each view is built field by field from an
 * explicit list, so internal fields are ABSENT from sales and customer views (never null, never
 * copied by a spread). Every view is validated against its strict contract schema before it leaves.
 */
import {
  type SupplierCostPricingView,
  supplierCostPricingViewSchema,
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
    fx: fxView(l),
    supplierTaxRuleCode: l.supplierTaxRuleCode,
    ...costSide(l),
  };
}

/** Cost-side fields of a line, shared by the full costing view and the supplier-cost view. */
function costSide(l: LineResult) {
  return {
    netCostPaise: s(l.netCostPaise),
    supplierTaxPaise: s(l.supplierTaxPaise),
    supplierTaxInLandedCostPaise: s(l.supplierTaxInLandedCostPaise),
    potentialItcPaise: s(l.potentialItcPaise),
    itc: { status: l.itc.status, conditions: [...l.itc.conditions] },
    landedCostPaise: s(l.landedCostPaise),
  };
}

function fxView(l: LineResult) {
  return l.fx === null
    ? null
    : {
        currency: l.fx.currency,
        rateToInr: fxRateText(l.fx),
        rateDate: l.fx.rateDate,
        source: l.fx.source,
        bufferBps: l.fx.bufferBps,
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
    ...costTotals(r),
  };
}
function costTotals(r: EngineResult) {
  return {
    netCostPaise: s(r.totals.netCostPaise),
    supplierTaxPaise: s(r.totals.supplierTaxPaise),
    supplierTaxInLandedCostPaise: s(r.totals.supplierTaxInLandedCostPaise),
    potentialItcPaise: s(r.totals.potentialItcPaise),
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

function warningsOf(r: EngineResult, snapshot: PricingSnapshot) {
  return [
    ...(snapshot.estimate ? [{ code: "ESTIMATE_RULES_NOT_APPROVED" as const, lineId: null }] : []),
    ...r.warnings,
  ];
}

/**
 * Supplier-cost view (caller has sensitive.supplier_costs, NOT sensitive.margins). Only the cost
 * side: no selling price, discount, customer tax, total, target or TCS — any of them next to landed
 * cost would reveal the margin. Warnings that describe the selling side are withheld too.
 */
export function toSupplierCostView(
  r: EngineResult,
  snapshot: PricingSnapshot,
): SupplierCostPricingView {
  const costSnapshot = Object.fromEntries(Object.entries(snapshot).filter(([k]) => k !== "tcs"));
  return supplierCostPricingViewSchema.parse({
    lines: r.lines.map((l) => ({
      id: l.id,
      category: l.category,
      description: l.description,
      quantity: l.quantity,
      costCurrency: l.costCurrency,
      unitCostMinor: s(l.unitCostMinor),
      costMinor: s(l.costMinor),
      fx: fxView(l),
      supplierTaxRuleCode: l.supplierTaxRuleCode,
      ...costSide(l),
    })),
    totals: costTotals(r),
    estimate: snapshot.estimate,
    warnings: warningsOf(r, snapshot).filter(
      (w) => w.code === "ESTIMATE_RULES_NOT_APPROVED" || w.code === "ITC_UNCONFIRMED",
    ),
    snapshot: costSnapshot,
  });
}

/** Full costing view with markup and margin (caller holds sensitive.margins). */
export function toCostingWithMarginsView(
  r: EngineResult,
  tcs: TcsNotice,
  snapshot: PricingSnapshot,
): CostingWithMarginsPricingView {
  return costingWithMarginsPricingViewSchema.parse({
    taxSummary: r.taxSummary.map(tax),
    tcs,
    estimate: snapshot.estimate,
    warnings: warningsOf(r, snapshot),
    target:
      r.target === null
        ? null
        : {
            requestedGrandTotalPaise: s(r.target.requested),
            achievedGrandTotalPaise: s(r.target.achieved),
            differencePaise: s(r.target.requested - r.target.achieved),
            exact: r.target.requested === r.target.achieved,
            belowLandedCost: r.target.ratioPpb < 0n,
          },
    snapshot,
    lines: r.lines.map((l) => ({ ...costingLine(l), ...marginFields(l) })),
    totals: { ...costingTotals(r), ...marginFields(r.totals) },
  });
}
