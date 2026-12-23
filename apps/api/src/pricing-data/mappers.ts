/** Database ↔ contract mapping for pricing data. Dates are calendar dates (UTC midnight). */
import {
  type ExchangeRate,
  exchangeRateSchema,
  type GstRegistration,
  gstRegistrationSchema,
  type TaxRule,
  type TaxRuleConditions,
  taxRuleConditionsSchema,
  taxRuleSchema,
} from "@ghar/contracts";
import type {
  ExchangeRate as DbExchangeRate,
  GstRegistration as DbGstRegistration,
  GstRegistrationAddress as DbGstRegistrationAddress,
  TaxRule as DbTaxRule,
} from "../generated/prisma/client";
import type { ResolvedRule } from "../pricing/engine";

export const toDay = (d: Date): string => d.toISOString().slice(0, 10);
export const fromDay = (s: string): Date => new Date(`${s}T00:00:00.000Z`);

export function conditionsOf(r: DbTaxRule): TaxRuleConditions {
  return taxRuleConditionsSchema.parse(r.conditions ?? {});
}

export function toTaxRuleView(r: DbTaxRule): TaxRule {
  const approved =
    r.caName !== null &&
    r.caMembershipNumber !== null &&
    r.caApprovalDate !== null &&
    r.caApprovalReference !== null &&
    r.approvalRecordedById !== null &&
    r.approvalRecordedAt !== null;
  return taxRuleSchema.parse({
    id: r.id,
    code: r.code,
    name: r.name,
    taxType: r.taxType,
    side: r.side,
    supplyModels: r.supplyModels,
    categories: r.categories,
    sac: r.sac,
    rateBps: r.rateBps,
    itcPolicy: r.itcPolicy,
    valuationMethod: r.valuationMethod,
    posMethod: r.posMethod,
    conditions: conditionsOf(r),
    effectiveFrom: toDay(r.effectiveFrom),
    effectiveTo: r.effectiveTo ? toDay(r.effectiveTo) : null,
    notificationRef: r.notificationRef,
    status: r.status,
    caApproval: approved
      ? {
          caName: r.caName,
          caMembershipNumber: r.caMembershipNumber,
          caFirmName: r.caFirmName,
          caApprovalDate: r.caApprovalDate ? toDay(r.caApprovalDate) : null,
          caApprovalReference: r.caApprovalReference,
          note: r.caApprovalNote,
          recordedByUserId: r.approvalRecordedById,
          recordedAt: r.approvalRecordedAt?.toISOString(),
          credentialsVerifiedBySystem: false,
        }
      : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  });
}

export function toResolvedRule(r: DbTaxRule): ResolvedRule {
  return {
    id: r.id,
    code: r.code,
    taxType: r.taxType,
    side: r.side,
    rateBps: r.rateBps,
    itcPolicy: r.itcPolicy,
    valuationMethod: r.valuationMethod,
    posMethod: r.posMethod,
    conditions: conditionsOf(r),
    effectiveFrom: toDay(r.effectiveFrom),
    effectiveTo: r.effectiveTo ? toDay(r.effectiveTo) : null,
    status: r.status,
  };
}

/** Decimal(18,8) → exact 8-decimal string (no float on the way). */
export const rateText = (r: DbExchangeRate): string => r.rateToInr.toFixed(8);

export function toExchangeRateView(r: DbExchangeRate): ExchangeRate {
  return exchangeRateSchema.parse({
    id: r.id,
    currency: r.currency,
    rateToInr: rateText(r),
    rateDate: toDay(r.rateDate),
    source: r.source,
    note: r.note,
    enteredByUserId: r.enteredById,
    createdAt: r.createdAt.toISOString(),
  });
}

/**
 * A registration as the contract shows it. `addresses` is the registration's address history ordered newest
 * first (take 1 gives the latest); absent or empty means no address has been entered yet (FIN-004, D-092).
 */
export function toGstRegistrationView(
  g: DbGstRegistration & { addresses?: DbGstRegistrationAddress[] },
): GstRegistration {
  const latest = g.addresses?.[0];
  return gstRegistrationSchema.parse({
    id: g.id,
    gstin: g.gstin,
    stateCode: g.stateCode,
    registrationType: g.registrationType,
    effectiveFrom: toDay(g.effectiveFrom),
    effectiveTo: g.effectiveTo ? toDay(g.effectiveTo) : null,
    isDefault: g.isDefault,
    createdAt: g.createdAt.toISOString(),
    address: latest
      ? {
          line1: latest.line1,
          line2: latest.line2,
          city: latest.city,
          pincode: latest.pincode,
        }
      : null,
  });
}
