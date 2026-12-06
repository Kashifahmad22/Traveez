/**
 * ORC-005 pricing and tax engine (D-054, FINANCIAL_AND_GST_RULES §5).
 *
 * PURE: no database, no clock, no randomness, no floating point. Given the same input it returns
 * the same output, bit for bit. Every rule, rate and setting it uses is passed in, already resolved
 * (apps/api/src/pricing-data), so the engine itself encodes no tax treatment: rates, valuation,
 * place-of-supply method and input-tax-credit policy all come from TaxRule data.
 *
 * Per line: cost → FX → supplier tax (+ ITC assessment) → landed cost → markup →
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

export const ENGINE_VERSION = "pricing-engine/1.1.0";

/** Markup ratio resolution for target pricing: parts per 10^9 of landed cost. */
export const TARGET_RATIO_SCALE = 1_000_000_000n;

export type ItcStatus = "NOT_APPLICABLE" | "NOT_ELIGIBLE" | "UNCONFIRMED";
export type ItcCondition =
  | "CA_APPROVAL_PENDING"
  | "SUPPLIER_TAX_INVOICE_UNVERIFIED"
  | "SUPPLIER_RETURN_FILING_UNVERIFIED"
  | "SUPPLIER_STATE_UNVERIFIED"
  | "SUPPLIER_STATE_DIFFERS_FROM_REGISTRATION"
  | "BLOCKED_CREDIT_NOT_REVIEWED";
export interface ItcAssessment {
  status: ItcStatus;
  conditions: ItcCondition[];
}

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
  /** Where the property is: place of supply (PROPERTY_LOCATION) only. Never used for ITC. */
  propertyStateCode?: string | undefined;
  /**
   * The supplier's GST registration state, ONLY when it comes from verified supplier registration
   * data held by the server. It is never taken from the request or inferred from the property.
   * No such data exists before supplier management (Phase 3), so the resolver leaves it undefined.
   */
  verifiedSupplierStateCode?: string | undefined;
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
  supplierTaxInLandedCostPaise: bigint;
  potentialItcPaise: bigint;
  itc: ItcAssessment;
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
  supplierTaxInLandedCostPaise: bigint;
  potentialItcPaise: bigint;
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
  | "ITC_UNCONFIRMED"
  | "SELLING_BELOW_COST"
  | "TARGET_NOT_EXACT"
  | "PLACE_OF_SUPPLY_DEFAULTED_TO_AGENCY_STATE";

export interface EngineResult {
  lines: LineResult[];
  taxSummary: TaxComponent[];
  totals: Totals;
  warnings: { code: WarningCode; lineId: string | null }[];
  target: {
    requested: bigint;
    achieved: bigint;
    /** Markup ratio found, parts per 10^9 of landed cost (negative = below cost). */
    ratioPpb: bigint;
  } | null;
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
  itc: ItcAssessment;
  potentialItc: bigint;
  landed: bigint;
}

/**
 * Input tax credit assessment (D-054 hardening). Two rule flags can only EXCLUDE credit; they can
 * never confirm it. Credit also depends on facts the engine cannot know at quotation time: a valid
 * tax invoice in the agency's name, the supplier's return filing, the supplier's GST registration
 * state against the agency registration (never the property's location), and the blocked-credit list. So the best a quotation can say is UNCONFIRMED,
 * and unconfirmed credit stays in landed cost (it is reported separately as potential ITC).
 */
export function assessItc(
  line: EngineLine,
  supplierTaxPaise: bigint,
  agencyStateCode: string,
): ItcAssessment {
  if (supplierTaxPaise === 0n || line.supplierRule === null)
    return { status: "NOT_APPLICABLE", conditions: [] };
  if (line.supplierRule.itcPolicy !== "FULL" || line.customerRule.itcPolicy !== "FULL")
    return { status: "NOT_ELIGIBLE", conditions: [] };
  const conditions: ItcCondition[] = [];
  if (line.supplierRule.status !== "APPROVED" || line.customerRule.status !== "APPROVED")
    conditions.push("CA_APPROVAL_PENDING");
  conditions.push("SUPPLIER_TAX_INVOICE_UNVERIFIED", "SUPPLIER_RETURN_FILING_UNVERIFIED");
  // The supplier's registration state, not the property's location, decides this condition.
  if (line.verifiedSupplierStateCode === undefined) conditions.push("SUPPLIER_STATE_UNVERIFIED");
  else if (line.verifiedSupplierStateCode !== agencyStateCode)
    conditions.push("SUPPLIER_STATE_DIFFERS_FROM_REGISTRATION");
  conditions.push("BLOCKED_CREDIT_NOT_REVIEWED");
  return { status: "UNCONFIRMED", conditions };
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
  const itc = assessItc(line, s.supplierTaxPaise, input.agencyStateCode);
  return {
    line,
    path,
    costMinor,
    fx,
    netCostPaise: s.netCostPaise,
    supplierTaxPaise: s.supplierTaxPaise,
    itc,
    potentialItc: itc.status === "UNCONFIRMED" ? s.supplierTaxPaise : 0n,
    // No credit is confirmed at quotation time, so all supplier tax is cost.
    landed: assertInt64(s.netCostPaise + s.supplierTaxPaise),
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
      supplierTaxInLandedCostPaise: c.supplierTaxPaise,
      potentialItcPaise: c.potentialItc,
      itc: c.itc,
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

/** Per-line markup for a uniform ratio r (parts per 10^9): round(landed × r / 10^9). */
function markupsForRatio(r: bigint, costs: CostStage[]): bigint[] {
  return costs.map((c) => divRound(c.landed * r, TARGET_RATIO_SCALE));
}

/** True when a line's customer tax can only rise as its selling value rises. */
function taxIsMonotone(rule: ResolvedRule): boolean {
  if (rule.valuationMethod !== "TARIFF_SLAB") return true;
  const slabs = rule.conditions.tariffSlabs ?? [];
  return slabs.every((s, i) => i === 0 || s.rateBps >= (slabs[i - 1]?.rateBps ?? 0));
}

/**
 * Target price ("all-inclusive ₹X"), solved exactly within a stated domain.
 *
 * One uniform markup ratio r (parts per 10^9) is applied to every line's landed cost. Let
 * F(r) = grand total. F is NON-DECREASING in r because, for every line:
 *   - markup = round(landed × r / 10^9) is non-decreasing in r (landed ≥ 0, rounding is monotone);
 *   - customer tax is non-decreasing in the selling value (FULL_VALUE, DEEMED_VALUE and
 *     OUT_OF_SCOPE trivially; TARIFF_SLAB when slab rates never decrease, otherwise rejected);
 *   - discounts cannot be combined with a target (contract), and place of supply does not depend
 *     on r.
 * Domain: r ∈ [−10^9, hi]. r = −10^9 sells every line at 0, so F = 0 ≤ target (target ≥ 0); hi is
 * found with F(hi) > target. Binary search on a monotone F returns r* = max{r : F(r) ≤ target}.
 * GUARANTEE: F(r*) ≤ target and F(r* + 1) > target, so no uniform ratio gets closer from below.
 * An exact hit is NOT guaranteed (rounding steps, slab jumps): the result reports it.
 */
function solveTarget(input: EngineInput, costs: CostStage[], target: bigint) {
  const landed = sum(costs.map((c) => c.landed));
  if (landed <= 0n)
    throw new PricingError(
      "target_needs_cost",
      "targetGrandTotalPaise",
      "Target pricing needs a positive landed cost",
    );
  costs.forEach((c) => {
    if (!taxIsMonotone(c.line.customerRule))
      throw new PricingError(
        "target_not_supported",
        `${c.path}.category`,
        `${c.line.customerRule.code}: slab rates decrease, so a target price is not well defined`,
      );
  });
  const f = (r: bigint) =>
    grandTotal(priceWithMarkups(input, costs, markupsForRatio(r, costs)).lines);
  let lo = -TARGET_RATIO_SCALE;
  // Selling value at ratio r is about landed × (1 + r/10^9), which exceeds the target once
  // r > (target − landed) × 10^9 / landed; start just above that and widen if rounding disagrees.
  let hi = ((target - landed) * TARGET_RATIO_SCALE) / landed + 2n;
  if (hi <= lo) hi = lo + 1n;
  while (f(hi) <= target) hi += hi > 0n ? hi : TARGET_RATIO_SCALE;
  while (hi - lo > 1n) {
    const mid = lo + (hi - lo) / 2n;
    if (f(mid) <= target) lo = mid;
    else hi = mid;
  }
  return { markups: markupsForRatio(lo, costs), ratioPpb: lo };
}

/**
 * Grand total at a uniform markup ratio (parts per 10^9), with no discounts. Exposed so tests can
 * check the solver's guarantee (monotonicity, maximality) directly.
 */
export function grandTotalAtRatio(input: EngineInput, ratioPpb: bigint): bigint {
  const sorted = [...input.lines].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const costs = sorted.map((l, i) => costStage(input, l, i));
  return grandTotal(priceWithMarkups(input, costs, markupsForRatio(ratioPpb, costs)).lines);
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
  let ratioPpb = 0n;
  if (input.targetGrandTotalPaise !== undefined) {
    ({ markups, ratioPpb } = solveTarget(input, costs, input.targetGrandTotalPaise));
  } else {
    markups = costs.map((c) =>
      c.line.markup.kind === "bps"
        ? applyBps(c.landed, c.line.markup.bps)
        : c.line.markup.amountPaise,
    );
  }
  const { lines, warnings } = priceWithMarkups(input, costs, markups);
  for (const l of lines)
    if (l.itc.status === "UNCONFIRMED") warnings.push({ code: "ITC_UNCONFIRMED", lineId: l.id });

  const t = (k: keyof LineResult) => sum(lines.map((l) => l[k] as bigint));
  const markupTotal = t("markupPaise");
  const landedTotal = t("landedCostPaise");
  const sellTotal = t("sellExTaxPaise");
  const marginTotal = t("marginPaise");
  const totals: Totals = {
    netCostPaise: t("netCostPaise"),
    supplierTaxPaise: t("supplierTaxPaise"),
    supplierTaxInLandedCostPaise: t("supplierTaxInLandedCostPaise"),
    potentialItcPaise: t("potentialItcPaise"),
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
    target = { requested: input.targetGrandTotalPaise, achieved: totals.grandTotalPaise, ratioPpb };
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
