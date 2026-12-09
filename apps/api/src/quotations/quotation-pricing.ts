/**
 * Quotation pricing glue (QUO-001-BE). Builds the ORC-005 engine request from the stored draft and
 * runs the existing engine, resolver and snapshot unchanged. Nothing about tax or rates is decided
 * here: rules come from TaxRule data through PricingDataResolver, settings from FinancialSettingsService.
 *
 * Engine errors map exactly as PricingService.preview maps them (400 field errors). The customer
 * (state, GSTIN) always comes from the Customer row, never from the request.
 */
import { InvalidInputException } from "../access/exceptions";
import type { Principal } from "../access/access-core";
import {
  type PricingSnapshot,
  type PricingPreviewRequest,
  type SupplyModel,
} from "@ghar/contracts";
import { MoneyError } from "@ghar/money";
import { calculate, type EngineResult, PricingError } from "../pricing/engine";
import { buildSnapshot } from "../pricing/snapshot";
import type { TcsNotice } from "../pricing/views";
import type { FinancialSetting } from "../generated/prisma/client";
import type { FinancialSettingsService } from "../pricing-data/finance-data.service";
import type { PricingDataResolver } from "../pricing-data/resolver.service";
import { decodeBig, encodeBig } from "./quotation-json";

/** One stored line of a version, as the pricing request needs it. */
export interface PricedLineInput {
  id: string;
  sortOrder: number;
  category: PricingPreviewRequest["lines"][number]["category"];
  description: string;
  quantity: number;
  costCurrency: string | null;
  unitCostMinor: bigint | null;
  supplierTaxRuleCode: string | null;
  supplierPriceIncludesTax: boolean | null;
  markup: unknown;
  discount: unknown;
  unitDays: number | null;
  propertyStateCode: string | null;
}

/** What the engine stores for one version (the `engineResult` column, decoded). */
export interface StoredEngine {
  result: EngineResult;
  tcs: TcsNotice;
  estimate: boolean;
  snapshot: PricingSnapshot;
}

export interface PricingDeps {
  readonly resolver: PricingDataResolver;
  readonly settings: FinancialSettingsService;
}

/** The request the engine prices: every line priced, the customer from the Customer row. */
export function buildPricingRequest(args: {
  quoteDate: string;
  customer: { stateCode: string | null; gstin: string | null };
  supplyModel: SupplyModel | null;
  isOverseasPackage: boolean;
  quoteDiscount: unknown;
  targetGrandTotalPaise: bigint | null;
  lines: PricedLineInput[];
}): PricingPreviewRequest {
  const sorted = [...args.lines].sort((a, b) => a.sortOrder - b.sortOrder);
  const lines = sorted.map((l) => {
    if (l.costCurrency === null || l.unitCostMinor === null || l.markup === null) {
      throw new InvalidInputException([
        {
          path: `lines.${l.sortOrder}`,
          code: "pricing_incomplete",
          message: "Every line needs its cost and markup",
        },
      ]);
    }
    return {
      id: l.id,
      category: l.category,
      description: l.description,
      quantity: l.quantity,
      unitCost: { currency: l.costCurrency, amountMinor: l.unitCostMinor.toString() },
      supplierTaxRuleCode: l.supplierTaxRuleCode,
      supplierPriceIncludesTax: l.supplierPriceIncludesTax ?? false,
      markup: l.markup,
      ...(l.discount !== null ? { discount: l.discount } : {}),
      ...(l.unitDays !== null ? { unitDays: l.unitDays } : {}),
      ...(l.propertyStateCode !== null ? { propertyStateCode: l.propertyStateCode } : {}),
    };
  });
  return {
    quoteDate: args.quoteDate,
    ...(args.supplyModel !== null ? { supplyModel: args.supplyModel } : {}),
    customer: { stateCode: args.customer.stateCode, gstin: args.customer.gstin },
    isOverseasPackage: args.isOverseasPackage,
    fx: { mode: "LATEST_ON_DATE" },
    lines,
    ...(args.quoteDiscount !== null ? { quoteDiscount: args.quoteDiscount } : {}),
    ...(args.targetGrandTotalPaise !== null
      ? { targetGrandTotalPaise: args.targetGrandTotalPaise.toString() }
      : {}),
  } as PricingPreviewRequest;
}

/**
 * Runs the engine for one request. Same mapping as PricingService.preview: engine and money errors
 * become 400 field errors. Reads only; nothing is written here.
 */
export async function runPricing(
  deps: PricingDeps,
  p: Principal,
  req: PricingPreviewRequest,
): Promise<StoredEngine> {
  try {
    const settings: FinancialSetting = await deps.settings.load(p.organizationId);
    const resolved = await deps.resolver.resolve(p, req, settings);
    const result = calculate(resolved.engine);
    const snapshot = buildSnapshot({
      quoteDate: req.quoteDate,
      supplyModel: resolved.engine.supplyModel,
      agencyStateCode: resolved.engine.agencyStateCode,
      gstRegistrationId: resolved.gstRegistrationId,
      customerStateCode: resolved.engine.customerStateCode,
      tcs: resolved.tcs,
      result,
      extraRules: resolved.extraRules,
      request: req,
    });
    return { result, tcs: resolved.tcs, estimate: snapshot.estimate, snapshot };
  } catch (e) {
    if (e instanceof PricingError)
      throw new InvalidInputException([{ path: e.path, code: e.code, message: e.message }]);
    if (e instanceof MoneyError)
      throw new InvalidInputException([
        e.code === "amount_out_of_range"
          ? {
              path: "lines",
              code: "amount_out_of_range",
              message: "An amount exceeds the supported range",
            }
          : { path: "fx", code: "invalid_rate", message: e.message },
      ]);
    throw e;
  }
}

/** The stored form of an engine run (bigints encoded). Lines are kept in sortOrder. */
export function encodeStoredEngine(stored: StoredEngine, lineOrder: readonly string[]): unknown {
  const rank = new Map(lineOrder.map((id, i) => [id, i]));
  const ordered: EngineResult = {
    ...stored.result,
    lines: [...stored.result.lines].sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0)),
  };
  return encodeBig({
    result: ordered,
    tcs: stored.tcs,
    estimate: stored.estimate,
    snapshot: stored.snapshot,
  });
}

/** Reads the stored engine output back (bigints restored). */
export function decodeStoredEngine(json: unknown): StoredEngine {
  return decodeBig<StoredEngine>(json);
}

/**
 * Copies a stored engine output with new line ids (revision: the copied lines get new row ids).
 * Line ids are rewritten in the result lines and in the warnings that refer to them.
 */
export function remapStoredEngine(json: unknown, idMap: ReadonlyMap<string, string>): unknown {
  const s = decodeStoredEngine(json);
  const map = (id: string) => idMap.get(id) ?? id;
  const next: StoredEngine = {
    ...s,
    result: {
      ...s.result,
      lines: s.result.lines.map((l) => ({ ...l, id: map(l.id) })),
      warnings: s.result.warnings.map((w) => ({
        ...w,
        lineId: w.lineId === null ? null : map(w.lineId),
      })),
    },
  };
  return encodeBig(next);
}
