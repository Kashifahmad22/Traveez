/**
 * Resolves everything the pure engine needs for a quote date: the agency's GST state, the customer
 * and supplier TaxRule for every line, FX rates and the TCS notice. READ-ONLY: it never writes.
 *
 * Rule eligibility: status APPROVED or PENDING_CA (drafts never price), effective on the quote
 * date. When any APPROVED rule matches, only APPROVED rules are considered. Zero matches →
 * tax_rule_missing; more than one → tax_rule_ambiguous. Nothing is guessed.
 */
import { Inject, Injectable } from "@nestjs/common";
import {
  type CurrencyCode,
  currencyExponent,
  type PricingPreviewRequest,
  type SupplyModel,
} from "@ghar/contracts";
import { parseMinor, parseRate } from "@ghar/money";
import type { Principal } from "../access/access-core";
import { PrismaService, type Tx } from "../db/prisma.service";
import type { FinancialSetting, TaxRule as DbTaxRule } from "../generated/prisma/client";
import {
  type EngineInput,
  type EngineLine,
  PricingError,
  type ResolvedFx,
  type ResolvedRule,
} from "../pricing/engine";
import type { TcsNotice } from "../pricing/views";
import { conditionsOf, fromDay, rateText, toDay, toResolvedRule } from "./mappers";

export interface Resolved {
  engine: EngineInput;
  /** Default GST registration whose period covers the quote date. */
  gstRegistrationId: string;
  tcs: TcsNotice;
  /** Rules used outside line pricing (TCS), recorded in the snapshot. */
  extraRules: ResolvedRule[];
}

function effectiveOn(r: DbTaxRule, day: Date): boolean {
  return r.effectiveFrom <= day && (r.effectiveTo === null || r.effectiveTo >= day);
}

/** The rule statuses that price (drafts and retired rules never do). */
const PRICING_RULE_STATUSES = ["APPROVED", "PENDING_CA"] as const;

/** TCS rules that apply to overseas tour packages (taxType TCS, appliesTo OVERSEAS_TOUR_PACKAGE). */
function tcsCandidates(rules: DbTaxRule[]): DbTaxRule[] {
  return rules.filter(
    (r) => r.taxType === "TCS" && conditionsOf(r).appliesTo === "OVERSEAS_TOUR_PACKAGE",
  );
}

/**
 * The TCS rule of overseas packages effective on `day` (FIN-007, D-096), read by the same rule-by-date
 * rules as the quotation engine (APPROVED preferred, PENDING_CA otherwise). Null when none applies.
 * Several rules on one day → PricingError tax_rule_ambiguous (the caller decides what that means).
 */
export async function tcsRuleOn(
  db: Pick<Tx, "taxRule">,
  organizationId: string,
  day: Date,
): Promise<DbTaxRule | null> {
  const rules = (
    await db.taxRule.findMany({
      where: { organizationId, status: { in: [...PRICING_RULE_STATUSES] } },
    })
  ).filter((r) => effectiveOn(r, day));
  const candidates = tcsCandidates(rules);
  if (candidates.length === 0) return null;
  return pick(candidates, "receivedOn", "TCS on overseas packages");
}

function pick(candidates: DbTaxRule[], path: string, what: string): DbTaxRule {
  const approved = candidates.filter((r) => r.status === "APPROVED");
  const pool = approved.length > 0 ? approved : candidates;
  if (pool.length === 0)
    throw new PricingError("tax_rule_missing", path, `No tax rule for ${what}`);
  if (pool.length > 1)
    throw new PricingError(
      "tax_rule_ambiguous",
      path,
      `Several rules match ${what}: ${pool.map((r) => r.code).join(", ")}`,
    );
  return pool[0] as DbTaxRule;
}

@Injectable()
export class PricingDataResolver {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async resolve(
    p: Principal,
    req: PricingPreviewRequest,
    settings: FinancialSetting,
  ): Promise<Resolved> {
    const org = p.organizationId;
    const day = fromDay(req.quoteDate);

    const supplyModel: SupplyModel | null = req.supplyModel ?? settings.defaultSupplyModel;
    if (supplyModel === null)
      throw new PricingError(
        "supply_model_missing",
        "supplyModel",
        "No supply model chosen or configured",
      );

    const registration = await this.prisma.gstRegistration.findFirst({
      // Default periods never overlap (trigger), so at most one row matches a day.
      where: {
        organizationId: org,
        isDefault: true,
        effectiveFrom: { lte: day },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: day } }],
      },
      orderBy: { effectiveFrom: "desc" },
    });
    if (!registration)
      throw new PricingError(
        "gst_registration_missing",
        "quoteDate",
        "No default GST registration on this date",
      );

    const rules = (
      await this.prisma.taxRule.findMany({
        where: { organizationId: org, status: { in: [...PRICING_RULE_STATUSES] } },
      })
    ).filter((r) => effectiveOn(r, day));

    const fx = await this.fx(org, req, settings, day);

    const lines: EngineLine[] = req.lines.map((l, i) => {
      const path = `lines.${i}`;
      const customer = pick(
        rules.filter(
          (r) =>
            r.side === "CUSTOMER" &&
            r.taxType === "GST" &&
            r.supplyModels.includes(supplyModel) &&
            r.categories.includes(l.category),
        ),
        `${path}.category`,
        `${supplyModel} / ${l.category}`,
      );
      let supplier: DbTaxRule | null = null;
      if (l.supplierTaxRuleCode !== null) {
        const byCode = rules.filter((r) => r.code === l.supplierTaxRuleCode && r.taxType === "GST");
        supplier = pick(byCode, `${path}.supplierTaxRuleCode`, l.supplierTaxRuleCode);
        if (supplier.side !== "SUPPLIER")
          throw new PricingError(
            "tax_rule_wrong_side",
            `${path}.supplierTaxRuleCode`,
            "Not a supplier rule",
          );
      }
      return {
        id: l.id,
        category: l.category,
        description: l.description,
        quantity: l.quantity,
        costCurrency: l.unitCost.currency,
        costExponent: currencyExponent(l.unitCost.currency),
        unitCostMinor: parseMinor(l.unitCost.amountMinor),
        supplierRule: supplier === null ? null : toResolvedRule(supplier),
        supplierPriceIncludesTax: l.supplierPriceIncludesTax,
        customerRule: toResolvedRule(customer),
        markup:
          l.markup.kind === "bps"
            ? { kind: "bps", bps: l.markup.bps }
            : { kind: "amount", amountPaise: parseMinor(l.markup.amountPaise) },
        discount:
          l.discount === undefined
            ? undefined
            : l.discount.kind === "bps"
              ? { kind: "bps", bps: l.discount.bps }
              : { kind: "amount", amountPaise: parseMinor(l.discount.amountPaise) },
        unitDays: l.unitDays,
        propertyStateCode: l.propertyStateCode,
      };
    });

    const { tcs, extraRules } = this.tcs(req, settings, rules);

    return {
      gstRegistrationId: registration.id,
      engine: {
        supplyModel,
        agencyStateCode: registration.stateCode,
        customerStateCode: req.customer.stateCode,
        lines,
        fx,
        quoteDiscount:
          req.quoteDiscount === undefined
            ? undefined
            : req.quoteDiscount.kind === "bps"
              ? { kind: "bps", bps: req.quoteDiscount.bps }
              : { kind: "amount", amountPaise: parseMinor(req.quoteDiscount.amountPaise) },
        targetGrandTotalPaise:
          req.targetGrandTotalPaise === undefined
            ? undefined
            : parseMinor(req.targetGrandTotalPaise),
      },
      tcs,
      extraRules,
    };
  }

  private async fx(
    org: string,
    req: PricingPreviewRequest,
    settings: FinancialSetting,
    day: Date,
  ): Promise<Map<string, ResolvedFx>> {
    const needed = new Map<string, string>(); // currency → first line path
    req.lines.forEach((l, i) => {
      if (l.unitCost.currency !== "INR" && !needed.has(l.unitCost.currency))
        needed.set(l.unitCost.currency, `lines.${i}.unitCost.currency`);
    });
    const out = new Map<string, ResolvedFx>();
    if (req.fx.mode === "PINNED") {
      for (const r of req.fx.rates) {
        if (!needed.has(r.currency))
          throw new PricingError(
            "fx_rate_unused",
            "fx.rates",
            `${r.currency} is not used by any line`,
          );
        out.set(r.currency, {
          currency: r.currency,
          exponent: currencyExponent(r.currency),
          rateScaled: parseRate(r.rateToInr),
          rateDate: r.rateDate,
          source: r.source,
          bufferBps: r.bufferBps,
        });
      }
    } else {
      for (const currency of needed.keys()) {
        const row = await this.prisma.exchangeRate.findFirst({
          where: { organizationId: org, currency, rateDate: { lte: day } },
          orderBy: [{ rateDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
        });
        if (!row) continue;
        out.set(currency, {
          currency,
          exponent: currencyExponent(currency as CurrencyCode),
          rateScaled: parseRate(rateText(row)),
          rateDate: toDay(row.rateDate),
          source: row.source,
          bufferBps: settings.fxBufferBps,
        });
      }
    }
    for (const [currency, path] of needed)
      if (!out.has(currency))
        throw new PricingError(
          "fx_rate_missing",
          path,
          `No ${currency} rate on or before ${req.quoteDate}`,
        );
    return out;
  }

  /** TCS is not computed on a quotation: it is collected per receipt (Phase 5). Notice only. */
  private tcs(
    req: PricingPreviewRequest,
    settings: FinancialSetting,
    rules: DbTaxRule[],
  ): { tcs: TcsNotice; extraRules: ResolvedRule[] } {
    if (!req.isOverseasPackage)
      return { tcs: { status: "NOT_APPLICABLE", ruleCode: null, rateBps: null }, extraRules: [] };
    if (!settings.tcsEnabled)
      return { tcs: { status: "DISABLED", ruleCode: null, rateBps: null }, extraRules: [] };
    const candidates = tcsCandidates(rules);
    if (candidates.length === 0)
      return {
        tcs: { status: "RULE_NOT_CONFIGURED", ruleCode: null, rateBps: null },
        extraRules: [],
      };
    const rule = pick(candidates, "isOverseasPackage", "TCS on overseas packages");
    return {
      tcs: { status: "COLLECTED_ON_RECEIPT", ruleCode: rule.code, rateBps: rule.rateBps },
      extraRules: [toResolvedRule(rule)],
    };
  }
}
