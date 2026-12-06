/**
 * Immutable calculation snapshot (D-054): engine version, rounding policy, every rule and FX rate
 * used, and a sha256 of the canonical inputs. Same inputs → same hash → same result.
 */
import { createHash } from "node:crypto";
import type {
  PricingSnapshot,
  RoundingPolicy,
  SupplyModel,
  tcsNoticeSchema,
} from "@ghar/contracts";
import type { z } from "zod";
import { MONEY_VERSION } from "@ghar/money";
import { ENGINE_VERSION, type EngineResult, fxRateText, type ResolvedRule } from "./engine";

export const ROUNDING_POLICY: RoundingPolicy = {
  mode: "HALF_AWAY_FROM_ZERO",
  taxRounding: "PER_LINE_PER_COMPONENT",
  gstSplit: "CGST_SGST_ROUNDED_SEPARATELY",
  discountAllocation: "LARGEST_REMAINDER_BY_LINE_ID",
  fxConversion: "RATE_AND_BUFFER_SINGLE_ROUNDING",
  markupBase: "LANDED_COST",
  itcTreatment: "UNCONFIRMED_ITC_INCLUDED_IN_LANDED_COST",
  targetSolver: "UNIFORM_MARKUP_PPB_HIGHEST_NOT_EXCEEDING_TARGET",
};

/** JSON with object keys sorted at every level and bigints as strings: a stable byte sequence. */
export function canonicalJson(value: unknown): string {
  if (typeof value === "bigint") return JSON.stringify(value.toString());
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function ruleSnapshot(r: ResolvedRule): PricingSnapshot["rules"][number] {
  return {
    id: r.id,
    code: r.code,
    taxType: r.taxType,
    side: r.side,
    rateBps: r.rateBps,
    itcPolicy: r.itcPolicy,
    valuationMethod: r.valuationMethod,
    posMethod: r.posMethod,
    conditions: r.conditions,
    effectiveFrom: r.effectiveFrom,
    effectiveTo: r.effectiveTo,
    status: r.status,
  };
}

export function buildSnapshot(args: {
  quoteDate: string;
  supplyModel: SupplyModel;
  agencyStateCode: string;
  gstRegistrationId: string;
  customerStateCode: string | null;
  tcs: z.infer<typeof tcsNoticeSchema>;
  result: EngineResult;
  extraRules: ResolvedRule[];
  /** Normalised request: everything the caller sent, after defaults. */
  request: unknown;
}): PricingSnapshot {
  const rules = [...args.result.rulesUsed, ...args.extraRules]
    .filter((r, i, all) => all.findIndex((x) => x.id === r.id) === i)
    .map(ruleSnapshot);
  const fx = args.result.fxUsed.map((f) => ({
    currency: f.currency as PricingSnapshot["fx"][number]["currency"],
    rateToInr: fxRateText(f),
    rateDate: f.rateDate,
    source: f.source,
    bufferBps: f.bufferBps,
  }));
  const inputHash = sha256(
    canonicalJson({
      engineVersion: ENGINE_VERSION,
      moneyVersion: MONEY_VERSION,
      roundingPolicy: ROUNDING_POLICY,
      // Everything that can change the result: the request, every resolved value and setting.
      request: args.request,
      supplyModel: args.supplyModel,
      agencyStateCode: args.agencyStateCode,
      gstRegistrationId: args.gstRegistrationId,
      customerStateCode: args.customerStateCode,
      tcs: args.tcs,
      rules,
      fx,
    }),
  );
  return {
    engineVersion: ENGINE_VERSION,
    moneyVersion: MONEY_VERSION,
    roundingPolicy: ROUNDING_POLICY,
    quoteDate: args.quoteDate,
    supplyModel: args.supplyModel,
    agencyStateCode: args.agencyStateCode,
    gstRegistrationId: args.gstRegistrationId,
    customerStateCode: args.customerStateCode,
    tcs: args.tcs,
    fx,
    rules,
    estimate: rules.some((r) => r.status !== "APPROVED"),
    inputHash,
  };
}
