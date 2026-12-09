/**
 * Views of quotations (QUO-001-BE, D-076). Strict wire shapes come from packages/contracts; this file
 * only maps rows to them. Pricing views are rebuilt from the stored engine output with the existing
 * ORC-005 view functions (toSalesView, toCostingWithMarginsView, toCustomerView): no re-pricing.
 *
 * Audience (D-026, D-055): COSTING only when the caller holds all four cost keys; everyone else gets
 * SALES, whose shapes carry no cost, supplier, markup, margin, FX, snapshot, floor or pricing-input key.
 */
import {
  type CurrencyCode,
  type ItineraryDetail,
  type PricingSnapshot,
  type QuotationCustomerView,
  quotationCostingVersionSchema,
  quotationCustomerViewSchema,
  type QuotationDetail,
  type QuotationLinePricingInput,
  type QuotationSummary,
  quotationSalesVersionSchema,
  type QuotationVersion,
  type SensitivePermission,
} from "@ghar/contracts";
import type { z } from "zod";
import type { discountSchema } from "@ghar/contracts";
import { hasSensitive, type Principal } from "../access/access-core";
import { toMinorString } from "@ghar/money";
import type { Prisma } from "../generated/prisma/client";
import { toCostingWithMarginsView, toCustomerView, toSalesView } from "../pricing/views";
import { decodeStoredEngine } from "./quotation-pricing";

/** A discount as the request carries it (kind + string amount or bps). */
type RequestDiscount = z.output<typeof discountSchema>;

/** The four keys that together unlock the COSTING audience. */
export const COSTING_KEYS = [
  "sensitive.supplier_costs",
  "sensitive.hotel_rates",
  "sensitive.transport_costs",
  "sensitive.margins",
] as const satisfies readonly SensitivePermission[];

/** The first cost key the caller lacks, or null when the caller may see and write costs. */
export function missingCostingKey(p: Principal): SensitivePermission | null {
  return COSTING_KEYS.find((k) => !hasSensitive(p, k)) ?? null;
}

export function isCostingAudience(p: Principal): boolean {
  return missingCostingKey(p) === null;
}

export const QUOTATION_CORE_INCLUDE = {
  owner: { select: { id: true, name: true } },
  enquiry: { select: { archivedAt: true } },
  itinerary: { select: { title: true, optionNo: true, archivedAt: true } },
  customer: { select: { displayName: true, stateCode: true, gstin: true, archivedAt: true } },
} satisfies Prisma.QuotationInclude;

export type QuotationCoreRow = Prisma.QuotationGetPayload<{
  include: typeof QUOTATION_CORE_INCLUDE;
}>;

export const QUOTATION_LINES_ORDER = { sortOrder: "asc" } as const;

export type VersionRow = Prisma.QuotationVersionGetPayload<{ include: { lines: true } }>;

export type LineRow = VersionRow["lines"][number];

const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString());
const day = (d: Date | null): string | null => (d === null ? null : d.toISOString().slice(0, 10));

/** Selling total of a stored version, or null while it has no engine output. */
export function grandTotalOf(engineResult: unknown): string | null {
  if (engineResult === null || engineResult === undefined) return null;
  return toMinorString(decodeStoredEngine(engineResult).result.totals.grandTotalPaise);
}

export function summaryOf(
  q: QuotationCoreRow,
  newest: { versionNo: number; state: QuotationVersion["state"]; engineResult: unknown },
): QuotationSummary {
  return {
    id: q.id,
    number: q.number,
    enquiryId: q.enquiryId,
    itineraryId: q.itineraryId,
    itineraryOptionNo: q.itinerary.optionNo,
    itineraryTitle: q.itinerary.title,
    state: newest.state,
    currentVersionNo: newest.versionNo,
    grandTotalPaise: grandTotalOf(newest.engineResult),
    updatedAt: q.updatedAt.toISOString(),
  };
}

function salesLine(l: LineRow) {
  return {
    id: l.id,
    category: l.category,
    description: l.description,
    quantity: l.quantity,
    priced: l.costCurrency !== null,
  };
}

/** The line's cost-side inputs, exactly as they were priced (COSTING only). */
function pricingInputOf(l: LineRow): QuotationLinePricingInput | null {
  if (l.costCurrency === null || l.unitCostMinor === null || l.markup === null) return null;
  return {
    category: l.category,
    description: l.description,
    quantity: l.quantity,
    unitCost: { currency: l.costCurrency as CurrencyCode, amountMinor: l.unitCostMinor.toString() },
    supplierTaxRuleCode: l.supplierTaxRuleCode,
    supplierPriceIncludesTax: l.supplierPriceIncludesTax ?? false,
    markup: l.markup as QuotationLinePricingInput["markup"],
    ...(l.discount !== null ? { discount: l.discount as RequestDiscount } : {}),
    ...(l.unitDays !== null ? { unitDays: l.unitDays } : {}),
    ...(l.propertyStateCode !== null ? { propertyStateCode: l.propertyStateCode } : {}),
  };
}

/** One version for the caller's audience. Strict contract parse on the way out. */
export function versionOf(audience: "SALES" | "COSTING", v: VersionRow): QuotationVersion {
  const stored = v.engineResult === null ? null : decodeStoredEngine(v.engineResult);
  const meta = {
    versionNo: v.versionNo,
    state: v.state,
    quoteDate: day(v.quoteDate),
    approvalReasons: [...v.approvalReasons],
    decisionComment: v.decisionComment,
    createdAt: v.createdAt.toISOString(),
    finalizedAt: iso(v.finalizedAt),
    decidedAt: iso(v.decidedAt),
    validUntil: day(v.validUntil),
    inclusions: [...v.inclusions],
    exclusions: [...v.exclusions],
    termsText: v.termsText,
    paymentTermsText: v.paymentTermsText,
    notesToCustomer: v.notesToCustomer,
  };
  if (audience === "SALES") {
    return quotationSalesVersionSchema.parse({
      audience,
      ...meta,
      lines: v.lines.map(salesLine),
      pricing: stored === null ? null : toSalesView(stored.result, stored.tcs, stored.estimate),
    });
  }
  return quotationCostingVersionSchema.parse({
    audience,
    ...meta,
    lines: v.lines.map((l) => ({ ...salesLine(l), pricingInput: pricingInputOf(l) })),
    supplyModel: v.supplyModel,
    isOverseasPackage: v.isOverseasPackage,
    quoteDiscount: (v.quoteDiscount as RequestDiscount | null) ?? null,
    targetGrandTotalPaise: v.targetGrandTotalPaise?.toString() ?? null,
    pricing:
      stored === null ? null : toCostingWithMarginsView(stored.result, stored.tcs, stored.snapshot),
  });
}

/** The customer model of a finalised version: stored snapshots only, nothing re-priced. */
export function customerViewOf(q: QuotationCoreRow, v: VersionRow): QuotationCustomerView {
  if (v.engineResult === null || v.itinerarySnapshot === null || v.quoteDate === null) {
    throw new Error(`finalised quotation version ${v.id} has no snapshot`);
  }
  const stored = decodeStoredEngine(v.engineResult);
  const it = v.itinerarySnapshot as unknown as ItineraryDetail;
  return quotationCustomerViewSchema.parse({
    number: q.number,
    versionNo: v.versionNo,
    quoteDate: day(v.quoteDate),
    customerName: v.customerName,
    itinerary: {
      title: it.title,
      destinations: it.destinations,
      travelStart: it.travelStart,
      travelEnd: it.travelEnd,
      nights: it.nights,
      adults: it.adults,
      childAges: it.childAges,
      infants: it.infants,
      summary: it.summary,
      days: it.days,
    },
    validUntil: day(v.validUntil),
    inclusions: [...v.inclusions],
    exclusions: [...v.exclusions],
    termsText: v.termsText,
    paymentTermsText: v.paymentTermsText,
    notesToCustomer: v.notesToCustomer,
    pricing: toCustomerView(stored.result, stored.tcs, stored.estimate),
  });
}

/** The itinerary snapshot kept at finalisation (cost-free; ITINERARY detail shape). */
export function itinerarySnapshotOf(detail: ItineraryDetail): Prisma.InputJsonObject {
  return JSON.parse(JSON.stringify(detail)) as Prisma.InputJsonObject;
}

export function detailOf(args: {
  q: QuotationCoreRow;
  versions: {
    versionNo: number;
    state: QuotationVersion["state"];
    createdAt: Date;
    finalizedAt: Date | null;
  }[];
  newest: VersionRow;
  audience: "SALES" | "COSTING";
  allowedActions: QuotationDetail["allowedActions"];
  version: number;
  sharing: QuotationDetail["sharing"];
  conversion: QuotationDetail["conversion"];
}): QuotationDetail {
  const summary = summaryOf(args.q, args.newest);
  return {
    ...summary,
    customerId: args.q.customerId,
    owner: { employeeId: args.q.owner.id, name: args.q.owner.name },
    createdAt: args.q.createdAt.toISOString(),
    version: args.version,
    allowedActions: args.allowedActions,
    versions: args.versions.map((v) => ({
      versionNo: v.versionNo,
      state: v.state,
      createdAt: v.createdAt.toISOString(),
      finalizedAt: iso(v.finalizedAt),
    })),
    current: versionOf(args.audience, args.newest),
    sharing: args.sharing,
    conversion: args.conversion,
  };
}

export type { PricingSnapshot };
