/**
 * ORC-005 pricing and tax engine (D-054, FINANCIAL_AND_GST_RULES §5).
 *
 * PURE: no database, no clock, no randomness, no floating point. Given the same input it returns
 * the same output, bit for bit. Every rule, rate and setting it uses is passed in, already resolved
 * (apps/api/src/pricing-data), so the engine itself encodes no tax treatment: rates, valuation,
 * place-of-supply method and input-tax-credit policy all come from TaxRule data.
 *
 * Per line: cost → FX → supplier tax (creditable / non-creditable) → landed cost → markup →
 * line discount → share of quote discount → selling price ex tax → customer tax (per component).
 */
import {
  allocate,
  applyBps,
  assertInt64,
  convertMinor,
  divRound,
  formatRate,
  ratioBps,
  splitInclusive,
  sum,
} from "@ghar/money";
import type {
  PricingErrorCode,
  PricingLineCategory,
  SupplyModel,
  TaxRuleConditions,
  TaxRuleStatus,
} from "@ghar/contracts";

export const ENGINE_VERSION = "pricing-engine/1.0.0";

export class PricingError extends Error {
  constructor(
    readonly code: PricingErrorCode,
    readonly path: string,
    message: string,
  ) {
    super(message);
    this.name = "PricingError";
  }
}

export interface ResolvedRule {
  id: string;
  code: string;
  taxType: "GST" | "TCS";
  side: "CUSTOMER" | "SUPPLIER";
  rateBps: number;
  itcPolicy: "NONE" | "FULL";
  valuationMethod: "FULL_VALUE" | "TARIFF_SLAB" | "DEEMED_VALUE" | "OUT_OF_SCOPE";
  posMethod: "RECIPIENT_LOCATION" | "PROPERTY_LOCATION" | null;
  conditions: TaxRuleConditions;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: TaxRuleStatus;
}

export interface ResolvedFx {
  currency: string;
  exponent: number;
  rateScaled: bigint;
  rateDate: string;
  source: "MANUAL" | "RBI_REF" | "PROVIDER";
  bufferBps: number;
}

export type Markup = { kind: "bps"; bps: number } | { kind: "amount"; amountPaise: bigint };
export type Discount = { kind: "bps"; bps: number } | { kind: "amount"; amountPaise: bigint };

export interface EngineLine {
  id: string;
  category: PricingLineCategory;
  description: string;
  quantity: number;
  costCurrency: string;
  costExponent: number;
  unitCostMinor: bigint;
  supplierRule: ResolvedRule | null;
  supplierPriceIncludesTax: boolean;
  customerRule: ResolvedRule;
  markup: Markup;
  discount?: Discount | undefined;
  unitDays?: number | undefined;
  propertyStateCode?: string | undefined;
}

export interface EngineInput {
  supplyModel: SupplyModel;
  agencyStateCode: string;
  customerStateCode: string | null;
  lines: EngineLine[];
  fx: ReadonlyMap<string, ResolvedFx>;
  quoteDiscount?: Discount | undefined;
  targetGrandTotalPaise?: bigint | undefined;
}

export interface TaxComponent {
  component: "CGST" | "SGST" | "IGST";
  ruleCode: string;
  rateBps: number;
  taxablePaise: bigint;
  amountPaise: bigint;
}

export interface LineResult {
  id: string;
  category: PricingLineCategory;
  description: string;
  quantity: number;
  costCurrency: string;
  unitCostMinor: bigint;
  costMinor: bigint;
  fx: ResolvedFx | null;
  supplierTaxRuleCode: string | null;
  netCostPaise: bigint;
  supplierTaxPaise: bigint;
  creditableSupplierTaxPaise: bigint;
  nonCreditableSupplierTaxPaise: bigint;
  landedCostPaise: bigint;
  markupPaise: bigint;
  listPricePaise: bigint;
  lineDiscountPaise: bigint;
  quoteDiscountPaise: bigint;
  sellExTaxPaise: bigint;
  customerTax: TaxComponent[];
  customerTaxPaise: bigint;
  totalPaise: bigint;
  marginPaise: bigint;
  markupBps: bigint | null;
  marginBps: bigint | null;
}

export interface Totals {
  netCostPaise: bigint;
  supplierTaxPaise: bigint;
  creditableSupplierTaxPaise: bigint;
  nonCreditableSupplierTaxPaise: bigint;
  landedCostPaise: bigint;
  markupPaise: bigint;
  listPricePaise: bigint;
  discountPaise: bigint;
  sellExTaxPaise: bigint;
  customerTaxPaise: bigint;
  grandTotalPaise: bigint;
  marginPaise: bigint;
  markupBps: bigint | null;
  marginBps: bigint | null;
}

export type WarningCode =
  "SELLING_BELOW_COST" | "TARGET_NOT_EXACT" | "PLACE_OF_SUPPLY_DEFAULTED_TO_AGENCY_STATE";

export interface EngineResult {
  lines: LineResult[];
  taxSummary: TaxComponent[];
  totals: Totals;
  warnings: { code: WarningCode; lineId: string | null }[];
  target: { requested: bigint; achieved: bigint } | null;
  /** Every rule the calculation used, sorted by code then effectiveFrom. */
  rulesUsed: ResolvedRule[];
  /** Every FX rate the calculation used, sorted by currency. */
  fxUsed: ResolvedFx[];
}

// ---- helpers --------------------------------------------------------------------------------------

/** Rate for a TARIFF_SLAB rule: first slab whose bound covers value per unit per day. */
function slabRate(rule: ResolvedRule, value: bigint, unitDays: number | undefined, path: string) {
  if (unitDays === undefined)
    throw new PricingError("slab_needs_unit_days", path, `${rule.code} needs unitDays`);
  const units = BigInt(unitDays);
  for (const s of rule.conditions.tariffSlabs ?? []) {
    // value / units ≤ bound  ⇔  value ≤ bound × units (no division, no rounding)
    if (s.upToPaise === null || value <= BigInt(s.upToPaise) * units) return s.rateBps;
  }
  // Contract validation guarantees an unbounded last slab; this is a defensive stop.
  throw new PricingError("tax_rule_missing", path, `${rule.code} has no slab for this value`);
}

interface SupplierSide {
  netCostPaise: bigint;
  supplierTaxPaise: bigint;
}

/** Supplier tax on a line's converted cost, from the supplier rule (may be tax-inclusive). */
function supplierTax(line: EngineLine, costPaise: bigint, path: string): SupplierSide {
  const rule = line.supplierRule;
  if (rule === null || rule.valuationMethod === "OUT_OF_SCOPE")
    return { netCostPaise: costPaise, supplierTaxPaise: 0n };
  if (rule.valuationMethod === "DEEMED_VALUE")
    throw new PricingError(
      "tax_rule_wrong_side",
      path,
      `${rule.code}: deemed value is customer-only`,
    );
  if (!line.supplierPriceIncludesTax) {
    const rate =
      rule.valuationMethod === "TARIFF_SLAB"
        ? slabRate(rule, costPaise, line.unitDays, path)
        : rule.rateBps;
    return { netCostPaise: costPaise, supplierTaxPaise: applyBps(costPaise, rate) };
  }
  if (rule.valuationMethod === "FULL_VALUE") {
    const { net, tax } = splitInclusive(costPaise, rule.rateBps);
    return { netCostPaise: net, supplierTaxPaise: tax };
  }
  // Tax-inclusive slab price: the slab is decided on the net tariff, so try each slab's rate and
  // keep the first whose resulting net value falls inside that slab.
  for (const s of rule.conditions.tariffSlabs ?? []) {
    const { net, tax } = splitInclusive(costPaise, s.rateBps);
    if (slabRate(rule, net, line.unitDays, path) === s.rateBps)
      return { netCostPaise: net, supplierTaxPaise: tax };
  }
  throw new PricingError("tax_rule_missing", path, `${rule.code}: no consistent slab`);
}

function discountAmount(d: Discount | undefined, base: bigint, path: string): bigint {
  if (d === undefined) return 0n;
  const amount = d.kind === "bps" ? applyBps(base, d.bps) : d.amountPaise;
  if (amount > base)
    throw new PricingError("discount_exceeds_price", path, "Discount exceeds the price");
  return amount;
}

/** Customer tax for one line. Rounded per component (CGST and SGST separately). */
function customerTax(
  line: EngineLine,
  sellExTax: bigint,
  input: EngineInput,
  path: string,
  warn: (code: WarningCode, lineId: string) => void,
): TaxComponent[] {
  const rule = line.customerRule;
  if (rule.valuationMethod === "OUT_OF_SCOPE") return [];
  let rate = rule.rateBps;
  let taxable = sellExTax;
  if (rule.valuationMethod === "TARIFF_SLAB") rate = slabRate(rule, sellExTax, line.unitDays, path);
  if (rule.valuationMethod === "DEEMED_VALUE")
    taxable = applyBps(sellExTax, rule.conditions.deemedValueBps ?? 0);

  let pos: string;
  if (rule.posMethod === "PROPERTY_LOCATION") {
    if (line.propertyStateCode === undefined)
      throw new PricingError(
        "place_of_supply_unknown",
        `${path}.propertyStateCode`,
        "Property state needed",
      );
    pos = line.propertyStateCode;
  } else if (input.customerStateCode !== null) {
    pos = input.customerStateCode;
  } else {
    pos = input.agencyStateCode;
    warn("PLACE_OF_SUPPLY_DEFAULTED_TO_AGENCY_STATE", line.id);
  }

  if (pos === input.agencyStateCode) {
    const half = rate / 2; // even by contract validation
    const each = divRound(taxable * BigInt(rate), 20_000n);
    return [
      {
        component: "CGST",
        ruleCode: rule.code,
        rateBps: half,
        taxablePaise: taxable,
        amountPaise: each,
      },
      {
        component: "SGST",
        ruleCode: rule.code,
        rateBps: half,
        taxablePaise: taxable,
        amountPaise: each,
      },
    ];
  }
  return [
    {
      component: "IGST",
      ruleCode: rule.code,
      rateBps: rate,
      taxablePaise: taxable,
      amountPaise: applyBps(taxable, rate),
    },
  ];
}

// ---- engine ---------------------------------------------------------------------------------------

interface CostStage {
  line: EngineLine;
  path: string;
  costMinor: bigint;
  fx: ResolvedFx | null;
  netCostPaise: bigint;
  supplierTaxPaise: bigint;
  creditable: bigint;
  nonCreditable: bigint;
  landed: bigint;
}

function costStage(input: EngineInput, line: EngineLine, index: number): CostStage {
  const path = `lines.${index}`;
  const costMinor = assertInt64(line.unitCostMinor * BigInt(line.quantity));
  let fx: ResolvedFx | null = null;
  let costPaise = costMinor;
  if (line.costCurrency !== "INR") {
    const rate = input.fx.get(line.costCurrency);
    if (rate === undefined)
      throw new PricingError(
        "fx_rate_missing",
        `${path}.unitCost.currency`,
        `No ${line.costCurrency} rate`,
      );
    fx = rate;
    costPaise = convertMinor({
      amountMinor: costMinor,
      fromExponent: line.costExponent,
      toExponent: 2,
      rateScaled: rate.rateScaled,
      bufferBps: rate.bufferBps,
    });
  }
  const s = supplierTax(line, costPaise, path);
  // Creditable only if the supplier's tax is eligible AND the customer-side treatment allows ITC.
  const itc = line.customerRule.itcPolicy === "FULL" && line.supplierRule?.itcPolicy === "FULL";
  const creditable = itc ? s.supplierTaxPaise : 0n;
  const nonCreditable = s.supplierTaxPaise - creditable;
  return {
    line,
    path,
    costMinor,
    fx,
    netCostPaise: s.netCostPaise,
    supplierTaxPaise: s.supplierTaxPaise,
    creditable,
    nonCreditable,
    landed: assertInt64(s.netCostPaise + nonCreditable),
  };
}

function priceWithMarkups(
  input: EngineInput,
  costs: CostStage[],
  markups: bigint[],
): { lines: LineResult[]; warnings: EngineResult["warnings"] } {
  const warnings: EngineResult["warnings"] = [];
  const warn = (code: WarningCode, lineId: string | null) => warnings.push({ code, lineId });

  const lists = costs.map((c, i) => assertInt64(c.landed + (markups[i] ?? 0n)));
  const lineDiscounts = costs.map((c, i) =>
    discountAmount(c.line.discount, lists[i] ?? 0n, `${c.path}.discount`),
  );
  const afterLine = lists.map((l, i) => l - (lineDiscounts[i] ?? 0n));
  const base = sum(afterLine);
  const quoteDiscount = discountAmount(input.quoteDiscount, base, "quoteDiscount");
  const shares =
    quoteDiscount === 0n ? afterLine.map(() => 0n) : allocate(quoteDiscount, afterLine);

  const lines = costs.map((c, i): LineResult => {
    const markup = markups[i] ?? 0n;
    const sellExTax = (afterLine[i] ?? 0n) - (shares[i] ?? 0n);
    const tax = customerTax(c.line, sellExTax, input, c.path, warn);
    const customerTaxPaise = sum(tax.map((t) => t.amountPaise));
    const margin = sellExTax - c.landed;
    if (margin < 0n) warn("SELLING_BELOW_COST", c.line.id);
    return {
      id: c.line.id,
      category: c.line.category,
      description: c.line.description,
      quantity: c.line.quantity,
      costCurrency: c.line.costCurrency,
      unitCostMinor: c.line.unitCostMinor,
      costMinor: c.costMinor,
      fx: c.fx,
      supplierTaxRuleCode: c.line.supplierRule?.code ?? null,
      netCostPaise: c.netCostPaise,
      supplierTaxPaise: c.supplierTaxPaise,
      creditableSupplierTaxPaise: c.creditable,
      nonCreditableSupplierTaxPaise: c.nonCreditable,
      landedCostPaise: c.landed,
      markupPaise: markup,
      listPricePaise: lists[i] ?? 0n,
      lineDiscountPaise: lineDiscounts[i] ?? 0n,
      quoteDiscountPaise: shares[i] ?? 0n,
      sellExTaxPaise: sellExTax,
      customerTax: tax,
      customerTaxPaise,
      totalPaise: assertInt64(sellExTax + customerTaxPaise),
      marginPaise: margin,
      markupBps: ratioBps(markup, c.landed),
      marginBps: ratioBps(margin, sellExTax),
    };
  });
  return { lines, warnings };
}

const grandTotal = (lines: LineResult[]) => sum(lines.map((l) => l.totalPaise));

/** Splits a total markup across lines by landed cost (equal weights if every line costs 0). */
function spreadMarkup(total: bigint, costs: CostStage[]): bigint[] {
  const weights = costs.map((c) => (c.landed < 0n ? 0n : c.landed));
  return allocate(total, weights.some((w) => w > 0n) ? weights : weights.map(() => 1n));
}

/**
 * "All-inclusive ₹X": finds the total markup M whose grand total is closest to the target
 * (ties → the lower total, so the customer is never charged more than asked). Binary search on the
 * near-monotonic total, then an exact scan of the neighbourhood (per-line rounding can make the
 * function step by more than one paisa or wobble by one).
 */
function solveTarget(input: EngineInput, costs: CostStage[], target: bigint) {
  const landed = sum(costs.map((c) => c.landed));
  const f = (m: bigint) => grandTotal(priceWithMarkups(input, costs, spreadMarkup(m, costs)).lines);
  let lo = -landed;
  let hi = target;
  while (lo < hi) {
    const mid = lo + (hi - lo + 1n) / 2n;
    if (f(mid) <= target) lo = mid;
    else hi = mid - 1n;
  }
  let best = lo;
  let bestDiff: bigint | null = null;
  for (let m = lo - 25n; m <= lo + 25n; m++) {
    if (m < -landed) continue;
    const d = target - f(m);
    const abs = d < 0n ? -d : d;
    const bestAbs = bestDiff === null ? null : bestDiff < 0n ? -bestDiff : bestDiff;
    if (bestAbs === null || abs < bestAbs || (abs === bestAbs && d > 0n && (bestDiff ?? 0n) < 0n)) {
      best = m;
      bestDiff = d;
    }
  }
  return spreadMarkup(best, costs);
}

function summarise(lines: LineResult[]): TaxComponent[] {
  const map = new Map<string, TaxComponent>();
  for (const l of lines)
    for (const t of l.customerTax) {
      const key = `${t.component}|${t.ruleCode}|${t.rateBps}`;
      const cur = map.get(key);
      if (cur) {
        cur.taxablePaise += t.taxablePaise;
        cur.amountPaise += t.amountPaise;
      } else map.set(key, { ...t });
    }
  const order = { CGST: 0, SGST: 1, IGST: 2 } as const;
  return [...map.values()].sort((a, b) =>
    a.ruleCode === b.ruleCode
      ? a.rateBps === b.rateBps
        ? order[a.component] - order[b.component]
        : a.rateBps - b.rateBps
      : a.ruleCode < b.ruleCode
        ? -1
        : 1,
  );
}

export function calculate(input: EngineInput): EngineResult {
  // Canonical order: results never depend on the order lines were sent in.
  const sorted = [...input.lines].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const costs = sorted.map((l, i) => costStage(input, l, i));

  let markups: bigint[];
  if (input.targetGrandTotalPaise !== undefined) {
    markups = solveTarget(input, costs, input.targetGrandTotalPaise);
  } else {
    markups = costs.map((c) =>
      c.line.markup.kind === "bps"
        ? applyBps(c.landed, c.line.markup.bps)
        : c.line.markup.amountPaise,
    );
  }
  const { lines, warnings } = priceWithMarkups(input, costs, markups);

  const t = (k: keyof LineResult) => sum(lines.map((l) => l[k] as bigint));
  const markupTotal = t("markupPaise");
  const landedTotal = t("landedCostPaise");
  const sellTotal = t("sellExTaxPaise");
  const marginTotal = t("marginPaise");
  const totals: Totals = {
    netCostPaise: t("netCostPaise"),
    supplierTaxPaise: t("supplierTaxPaise"),
    creditableSupplierTaxPaise: t("creditableSupplierTaxPaise"),
    nonCreditableSupplierTaxPaise: t("nonCreditableSupplierTaxPaise"),
    landedCostPaise: landedTotal,
    markupPaise: markupTotal,
    listPricePaise: t("listPricePaise"),
    discountPaise: assertInt64(t("lineDiscountPaise") + t("quoteDiscountPaise")),
    sellExTaxPaise: sellTotal,
    customerTaxPaise: t("customerTaxPaise"),
    grandTotalPaise: t("totalPaise"),
    marginPaise: marginTotal,
    markupBps: ratioBps(markupTotal, landedTotal),
    marginBps: ratioBps(marginTotal, sellTotal),
  };

  let target: EngineResult["target"] = null;
  if (input.targetGrandTotalPaise !== undefined) {
    target = { requested: input.targetGrandTotalPaise, achieved: totals.grandTotalPaise };
    if (target.achieved !== target.requested)
      warnings.push({ code: "TARGET_NOT_EXACT", lineId: null });
  }

  const rules = new Map<string, ResolvedRule>();
  for (const l of sorted) {
    rules.set(l.customerRule.id, l.customerRule);
    if (l.supplierRule) rules.set(l.supplierRule.id, l.supplierRule);
  }
  const fxUsed = new Map<string, ResolvedFx>();
  for (const c of costs) if (c.fx) fxUsed.set(c.fx.currency, c.fx);

  return {
    lines,
    taxSummary: summarise(lines),
    totals,
    warnings: dedupe(warnings),
    target,
    rulesUsed: [...rules.values()].sort((a, b) =>
      a.code === b.code ? a.effectiveFrom.localeCompare(b.effectiveFrom) : a.code < b.code ? -1 : 1,
    ),
    fxUsed: [...fxUsed.values()].sort((a, b) => (a.currency < b.currency ? -1 : 1)),
  };
}

function dedupe(w: EngineResult["warnings"]): EngineResult["warnings"] {
  const seen = new Set<string>();
  return w.filter((x) => {
    const k = `${x.code}|${x.lineId ?? ""}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** FX rate as stored in snapshots ("2.45000000"). */
export function fxRateText(fx: ResolvedFx): string {
  return formatRate(fx.rateScaled);
}
