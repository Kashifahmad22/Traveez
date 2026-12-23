/**
 * ORC-005 pricing, tax-rule, exchange-rate and financial-settings contracts (D-054).
 *
 * - Amounts are integer strings in minor units; rates are integer bps; FX rates are decimal strings.
 * - Tax treatment is DATA: which rule applies to which supply model and line category, its rate,
 *   valuation and place-of-supply method all live in TaxRule rows that a CA approves. Nothing here
 *   assumes a GST rate.
 * - Three audiences (D-026): costing (internal), sales, customer. Sales and customer schemas have NO
 *   cost, supplier, markup or margin fields at all (strict objects: such keys fail validation).
 */
import { z } from "zod";
import { calendarDateSchema, idSchema, instantSchema } from "./common.js";
import {
  currencyCodeSchema,
  fxRateSchema,
  fxSnapshotSchema,
  minorUnitsSchema,
  moneySchema,
  nonNegativeMinorUnitsSchema,
  percentBpsSchema,
} from "./money.js";

// ---- Vocabulary ---------------------------------------------------------------------------------

/** FINANCIAL_AND_GST_RULES §2 models A–E. Names carry no rate: rates come from TaxRule data. */
export const SUPPLY_MODELS = [
  "TOUR_PACKAGE_NO_ITC",
  "TOUR_PACKAGE_WITH_ITC",
  "PURE_AGENT",
  "AIR_TICKETING",
  "STANDALONE_SERVICES",
] as const;
export const supplyModelSchema = z.enum(SUPPLY_MODELS);
export type SupplyModel = z.infer<typeof supplyModelSchema>;

export const PRICING_LINE_CATEGORIES = [
  "HOTEL",
  "TRANSPORT",
  "ACTIVITY",
  "FLIGHT",
  "SERVICE_FEE",
  "OTHER",
] as const;
export const pricingLineCategorySchema = z.enum(PRICING_LINE_CATEGORIES);
export type PricingLineCategory = z.infer<typeof pricingLineCategorySchema>;

export const taxTypeSchema = z.enum(["GST", "TCS"]);
/** CUSTOMER rules tax what the agency sells; SUPPLIER rules describe tax a supplier charges us. */
export const taxSideSchema = z.enum(["CUSTOMER", "SUPPLIER"]);
export const taxRuleStatusSchema = z.enum(["DRAFT", "PENDING_CA", "APPROVED", "RETIRED"]);
export type TaxRuleStatus = z.infer<typeof taxRuleStatusSchema>;
/**
 * CUSTOMER rule: may the agency claim input tax credit on supplier tax for lines taxed under it?
 * SUPPLIER rule: is the tax the supplier charges eligible for credit at all?
 * Supplier tax is creditable only when BOTH say FULL; otherwise it is a cost (landed cost).
 */
export const itcPolicySchema = z.enum(["NONE", "FULL"]);
/**
 * FULL_VALUE: tax on the line's selling value. TARIFF_SLAB: rate picked from slabs by the actual
 * value per unit per day (hotel rooms). DEEMED_VALUE: tax on a deemed share of the value (air
 * Rule 32(3)). OUT_OF_SCOPE: explicitly no tax on this line (e.g. pure-agent reimbursements).
 */
export const valuationMethodSchema = z.enum([
  "FULL_VALUE",
  "TARIFF_SLAB",
  "DEEMED_VALUE",
  "OUT_OF_SCOPE",
]);
export const posMethodSchema = z.enum(["RECIPIENT_LOCATION", "PROPERTY_LOCATION"]);
export const gstComponentSchema = z.enum(["CGST", "SGST", "IGST"]);

/** Two-digit GST state code ("07" Delhi, "29" Karnataka, "97" other territory). */
export const stateCodeSchema = z
  .string()
  .regex(/^[0-9]{2}$/, { error: "Use a 2-digit GST state code" });
export const gstinSchema = z
  .string()
  .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, { error: "Invalid GSTIN format" });
export const taxRuleCodeSchema = z
  .string()
  .regex(/^[A-Z][A-Z0-9_]{2,63}$/, { error: "Use 3–64 uppercase letters, digits or _" });
const sacSchema = z.string().regex(/^[0-9]{6}$/, { error: "SAC is 6 digits" });
const reason = z.string().trim().min(5).max(500);

/** Slab: rate applies while value per unit per day ≤ upToPaise; null = no upper bound (last). */
export const tariffSlabSchema = z.strictObject({
  upToPaise: nonNegativeMinorUnitsSchema.nullable(),
  rateBps: percentBpsSchema,
});
export const taxRuleConditionsSchema = z.strictObject({
  tariffSlabs: z.array(tariffSlabSchema).min(1).max(10).optional(),
  /** DEEMED_VALUE: share of the line value that is taxable (500 = 5% of basic fare). */
  deemedValueBps: percentBpsSchema.optional(),
  /** TCS only: what it applies to. */
  appliesTo: z.enum(["OVERSEAS_TOUR_PACKAGE"]).optional(),
});
export type TaxRuleConditions = z.infer<typeof taxRuleConditionsSchema>;

// ---- Tax rules ----------------------------------------------------------------------------------

const taxRuleFields = {
  code: taxRuleCodeSchema,
  name: z.string().trim().min(1).max(150),
  taxType: taxTypeSchema,
  side: taxSideSchema,
  /** CUSTOMER GST rules: the supply models and line categories this rule decides. */
  supplyModels: z.array(supplyModelSchema).max(SUPPLY_MODELS.length),
  categories: z.array(pricingLineCategorySchema).max(PRICING_LINE_CATEGORIES.length),
  sac: sacSchema.nullable(),
  rateBps: percentBpsSchema,
  itcPolicy: itcPolicySchema,
  valuationMethod: valuationMethodSchema,
  posMethod: posMethodSchema.nullable(),
  conditions: taxRuleConditionsSchema,
  effectiveFrom: calendarDateSchema,
  effectiveTo: calendarDateSchema.nullable(),
  notificationRef: z.string().trim().max(200).nullable(),
};

/** Cross-field rules shared by create and the stored view. Returns a list of field errors. */
function checkTaxRule(
  r: {
    taxType: string;
    side: string;
    rateBps: number;
    supplyModels: readonly string[];
    categories: readonly string[];
    valuationMethod: string;
    posMethod: string | null;
    conditions: TaxRuleConditions;
    effectiveFrom: string;
    effectiveTo: string | null;
  },
  ctx: z.RefinementCtx,
): void {
  const issue = (path: string, message: string) =>
    ctx.addIssue({ code: "custom", path: [path], message });
  if (r.effectiveTo !== null && r.effectiveTo < r.effectiveFrom)
    issue("effectiveTo", "Must not be before effectiveFrom");
  // CGST and SGST each carry half the rate, so customer GST rates must split into whole bps.
  const odd = (bps: number) => bps % 2 !== 0;
  if (r.taxType === "GST" && r.side === "CUSTOMER") {
    if (odd(r.rateBps) || (r.conditions.tariffSlabs ?? []).some((x) => odd(x.rateBps)))
      issue("rateBps", "Customer GST rates must be an even number of bps (CGST/SGST split)");
    if (r.supplyModels.length === 0) issue("supplyModels", "Customer GST rules need supply models");
    if (r.categories.length === 0) issue("categories", "Customer GST rules need categories");
    if (r.posMethod === null && r.valuationMethod !== "OUT_OF_SCOPE")
      issue("posMethod", "Customer GST rules need a place-of-supply method");
  }
  if (r.taxType === "TCS") {
    if (r.side !== "CUSTOMER") issue("side", "TCS is collected from customers");
    if (r.conditions.appliesTo === undefined) issue("conditions", "TCS rules need appliesTo");
  }
  if (r.valuationMethod === "TARIFF_SLAB") {
    const slabs = r.conditions.tariffSlabs ?? [];
    if (slabs.length === 0) issue("conditions", "TARIFF_SLAB needs tariffSlabs");
    slabs.forEach((s, i) => {
      const last = i === slabs.length - 1;
      if ((s.upToPaise === null) !== last)
        issue("conditions", "Only the last slab is unbounded, and it must be");
      const prev = slabs[i - 1]?.upToPaise;
      if (i > 0 && s.upToPaise !== null && prev && BigInt(s.upToPaise) <= BigInt(prev))
        issue("conditions", "Slab bounds must increase");
    });
  } else if (r.conditions.tariffSlabs !== undefined) {
    issue("conditions", "tariffSlabs only apply to TARIFF_SLAB");
  }
  if ((r.valuationMethod === "DEEMED_VALUE") !== (r.conditions.deemedValueBps !== undefined))
    issue("conditions", "deemedValueBps is required for, and only for, DEEMED_VALUE");
}

export const createTaxRuleRequestSchema = z
  .strictObject({ ...taxRuleFields, reason })
  .superRefine(checkTaxRule);
export type CreateTaxRuleRequest = z.infer<typeof createTaxRuleRequestSchema>;

/** Drafts only. Send the full rule (replace semantics keep cross-field checks simple). */
export const updateTaxRuleRequestSchema = createTaxRuleRequestSchema;

export const submitTaxRuleRequestSchema = z.strictObject({ reason });

/**
 * Owner records the CA's approval (D-054). The system stores what the owner entered and who
 * entered it; it does NOT verify the CA's credentials.
 */
export const approveTaxRuleRequestSchema = z.strictObject({
  caName: z.string().trim().min(2).max(150),
  caMembershipNumber: z.string().trim().min(3).max(30),
  caFirmName: z.string().trim().max(150).nullable().default(null),
  caApprovalDate: calendarDateSchema,
  /** Letter, email or engagement reference the owner holds. */
  caApprovalReference: z.string().trim().min(3).max(200),
  note: z.string().trim().max(1000).nullable().default(null),
});
export type ApproveTaxRuleRequest = z.infer<typeof approveTaxRuleRequestSchema>;

export const retireTaxRuleRequestSchema = z.strictObject({
  /** Last day the rule applies; defaults to keeping the current effectiveTo. */
  effectiveTo: calendarDateSchema.optional(),
  reason,
});

export const caApprovalSchema = z.strictObject({
  caName: z.string(),
  caMembershipNumber: z.string(),
  caFirmName: z.string().nullable(),
  caApprovalDate: calendarDateSchema,
  caApprovalReference: z.string(),
  note: z.string().nullable(),
  recordedByUserId: idSchema,
  recordedAt: instantSchema,
  /** Always false: the system records the approval, it does not verify the CA. */
  credentialsVerifiedBySystem: z.literal(false),
});

export const taxRuleSchema = z
  .strictObject({
    id: idSchema,
    ...taxRuleFields,
    status: taxRuleStatusSchema,
    caApproval: caApprovalSchema.nullable(),
    createdAt: instantSchema,
    updatedAt: instantSchema,
  })
  .superRefine(checkTaxRule);
export type TaxRule = z.infer<typeof taxRuleSchema>;

export const taxRuleListQuerySchema = z.strictObject({
  status: taxRuleStatusSchema.optional(),
  code: taxRuleCodeSchema.optional(),
});

// ---- Exchange rates ------------------------------------------------------------------------------

export const fxSourceSchema = z.enum(["MANUAL", "RBI_REF", "PROVIDER"]);
const foreignCurrencySchema = currencyCodeSchema.refine((c) => c !== "INR", {
  error: "INR needs no exchange rate",
});

export const createExchangeRateRequestSchema = z.strictObject({
  currency: foreignCurrencySchema,
  /** INR per 1 unit of the currency. */
  rateToInr: fxRateSchema,
  rateDate: calendarDateSchema,
  source: z.enum(["MANUAL", "RBI_REF"]),
  note: z.string().trim().max(300).optional(),
});
export const exchangeRateSchema = z.strictObject({
  id: idSchema,
  currency: currencyCodeSchema,
  rateToInr: fxRateSchema,
  rateDate: calendarDateSchema,
  source: fxSourceSchema,
  note: z.string().nullable(),
  enteredByUserId: idSchema,
  createdAt: instantSchema,
});
export type ExchangeRate = z.infer<typeof exchangeRateSchema>;
export const exchangeRateListQuerySchema = z.strictObject({
  currency: currencyCodeSchema.optional(),
  onOrBefore: calendarDateSchema.optional(),
});

// ---- Financial settings & GST registrations --------------------------------------------------------

export const taxPresentationSchema = z.enum(["SEPARATE_TAX_LINES", "TAX_INCLUSIVE_TOTAL"]);
/** Only NONE until the CA decides the round-off policy (FINANCIAL §9 Q7). */
export const invoiceRoundOffSchema = z.enum(["NONE"]);

const settingsFields = {
  /** Null until the agency (with its CA) chooses one: no supply model is assumed. */
  defaultSupplyModel: supplyModelSchema.nullable(),
  fxBufferBps: percentBpsSchema,
  taxPresentation: taxPresentationSchema,
  allowForeignQuoteCurrency: z.boolean(),
  tcsEnabled: z.boolean(),
  invoiceRoundOff: invoiceRoundOffSchema,
  /**
   * QUO-003 (D-088): when true (the default), the employee who finalised a quotation version may not
   * approve it, even with quotations.approve; a colleague must. The owner is exempt.
   */
  forbidSelfApproval: z.boolean(),
};
/** View without sensitive.margins: the margin floor is omitted entirely. */
export const financialSettingsSchema = z.strictObject({
  ...settingsFields,
  /** Production invoicing cannot be enabled in this release (FINANCIAL §8). */
  productionInvoicingEnabled: z.literal(false),
  version: z.number().int().min(0),
  updatedAt: instantSchema,
});
export const financialSettingsWithMarginsSchema = financialSettingsSchema.extend({
  marginFloorBps: percentBpsSchema,
});
export type FinancialSettings = z.infer<typeof financialSettingsSchema>;
export type FinancialSettingsWithMargins = z.infer<typeof financialSettingsWithMarginsSchema>;
export const updateFinancialSettingsRequestSchema = z.strictObject({
  ...settingsFields,
  /** Only accepted from callers holding sensitive.margins. */
  marginFloorBps: percentBpsSchema.optional(),
  expectedVersion: z.number().int().min(0),
  reason,
});

export const gstRegistrationTypeSchema = z.enum(["REGULAR", "COMPOSITION", "UNREGISTERED"]);
/**
 * A registration is in force on every day from effectiveFrom to effectiveTo, both inclusive
 * (effectiveTo null = open-ended). A DEFAULT registration supplies the agency state for pricing on
 * the days of its period; default periods of one organisation never overlap (database trigger).
 * Rows are never rewritten: the only change allowed is ending an open period once.
 */
export const createGstRegistrationRequestSchema = z
  .strictObject({
    gstin: gstinSchema.nullable(),
    stateCode: stateCodeSchema,
    registrationType: gstRegistrationTypeSchema,
    effectiveFrom: calendarDateSchema,
    effectiveTo: calendarDateSchema.nullable().default(null),
    isDefault: z.boolean().default(false),
    reason,
  })
  .superRefine((r, ctx) => {
    if (r.effectiveTo !== null && r.effectiveTo < r.effectiveFrom)
      ctx.addIssue({
        code: "custom",
        path: ["effectiveTo"],
        message: "Must not be before effectiveFrom",
      });
    if (r.gstin !== null && r.gstin.slice(0, 2) !== r.stateCode)
      ctx.addIssue({ code: "custom", path: ["stateCode"], message: "Must match the GSTIN" });
    if ((r.gstin === null) !== (r.registrationType === "UNREGISTERED"))
      ctx.addIssue({
        code: "custom",
        path: ["gstin"],
        message: "GSTIN is required unless unregistered",
      });
  });
/** A registration's place of business, printed on invoices (FIN-004, D-092). Entered by the owner, never inferred. */
export const postalAddressSchema = z.strictObject({
  line1: z.string().trim().min(1).max(120),
  line2: z.string().trim().min(1).max(120).nullable(),
  city: z.string().trim().min(1).max(60),
  pincode: z.string().regex(/^[1-9][0-9]{5}$/, { error: "PIN code is 6 digits" }),
});
export type PostalAddress = z.infer<typeof postalAddressSchema>;
export const gstRegistrationSchema = z.strictObject({
  id: idSchema,
  gstin: gstinSchema.nullable(),
  stateCode: stateCodeSchema,
  registrationType: gstRegistrationTypeSchema,
  effectiveFrom: calendarDateSchema,
  effectiveTo: calendarDateSchema.nullable(),
  isDefault: z.boolean(),
  createdAt: instantSchema,
  /** Latest address set for this registration (append-only history); null until the owner enters it. */
  address: postalAddressSchema.nullable(),
});
export type GstRegistration = z.infer<typeof gstRegistrationSchema>;
/** Ends an open-ended registration on `effectiveTo` (inclusive). Allowed once. */
export const endGstRegistrationRequestSchema = z.strictObject({
  effectiveTo: calendarDateSchema,
  reason,
});

// ---- Pricing preview: request --------------------------------------------------------------------

export const markupSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("bps"), bps: z.number().int().min(0).max(1_000_000) }),
  z.strictObject({ kind: z.literal("amount"), amountPaise: nonNegativeMinorUnitsSchema }),
]);
export const discountSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("bps"), bps: percentBpsSchema }),
  z.strictObject({ kind: z.literal("amount"), amountPaise: nonNegativeMinorUnitsSchema }),
]);

export const pricingLineInputSchema = z.strictObject({
  /** Caller's stable line id; lines are processed in id order, so results never depend on order. */
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  category: pricingLineCategorySchema,
  /** Customer-facing text. Itinerary content is referenced, never copied (D-025). */
  description: z.string().trim().max(300).default(""),
  itineraryItemId: idSchema.optional(),
  quantity: z.number().int().min(1).max(1_000_000),
  unitCost: moneySchema.refine((m) => !m.amountMinor.startsWith("-"), {
    error: "Cost must not be negative",
  }),
  supplierTaxRuleCode: taxRuleCodeSchema.nullable().default(null),
  supplierPriceIncludesTax: z.boolean().default(false),
  markup: markupSchema,
  discount: discountSchema.optional(),
  /** Units × days (rooms × nights) for TARIFF_SLAB rules: value per unit per day = value / unitDays. */
  unitDays: z.number().int().min(1).max(1_000_000).optional(),
  /** Where the property is, for PROPERTY_LOCATION place of supply. */
  propertyStateCode: stateCodeSchema.optional(),
});
export type PricingLineInput = z.infer<typeof pricingLineInputSchema>;

export const fxSelectionSchema = z.discriminatedUnion("mode", [
  /** Latest stored rate on or before quoteDate, plus the org buffer. */
  z.strictObject({ mode: z.literal("LATEST_ON_DATE") }),
  /**
   * Re-price with the exact rates of an earlier calculation ("keep previous rates"). One rate per
   * currency; the set must equal the foreign currencies the lines use (checked by the server).
   */
  z.strictObject({
    mode: z.literal("PINNED"),
    rates: z
      .array(fxSnapshotSchema)
      .min(1)
      .max(30)
      .refine((rs) => new Set(rs.map((r) => r.currency)).size === rs.length, {
        error: "One pinned rate per currency",
      })
      .refine((rs) => rs.every((r) => r.currency !== "INR"), { error: "INR needs no rate" }),
  }),
]);

export const pricingPreviewRequestSchema = z
  .strictObject({
    /** Date whose tax rules and FX rates apply. */
    quoteDate: calendarDateSchema,
    supplyModel: supplyModelSchema.optional(),
    customer: z
      .strictObject({
        stateCode: stateCodeSchema.nullable().default(null),
        gstin: gstinSchema.nullable().default(null),
      })
      .default({ stateCode: null, gstin: null }),
    isOverseasPackage: z.boolean().default(false),
    fx: fxSelectionSchema.default({ mode: "LATEST_ON_DATE" }),
    lines: z.array(pricingLineInputSchema).min(1).max(200),
    quoteDiscount: discountSchema.optional(),
    /** "All-inclusive ₹X": back-solves one markup across lines; line markups are ignored. */
    targetGrandTotalPaise: nonNegativeMinorUnitsSchema.optional(),
  })
  .superRefine((r, ctx) => {
    const ids = r.lines.map((l) => l.id);
    if (new Set(ids).size !== ids.length)
      ctx.addIssue({ code: "custom", path: ["lines"], message: "Line ids must be unique" });
    if (r.fx.mode === "PINNED")
      r.fx.rates.forEach((x, i) => {
        if (x.rateDate > r.quoteDate)
          ctx.addIssue({
            code: "custom",
            path: ["fx", "rates", i, "rateDate"],
            message: "A pinned rate cannot be dated after the quote date",
          });
      });
    if (r.customer.gstin !== null && r.customer.stateCode !== r.customer.gstin.slice(0, 2))
      ctx.addIssue({
        code: "custom",
        path: ["customer", "stateCode"],
        message: "Must match the GSTIN",
      });
    if (
      r.targetGrandTotalPaise !== undefined &&
      (r.quoteDiscount !== undefined || r.lines.some((l) => l.discount !== undefined))
    )
      ctx.addIssue({
        code: "custom",
        path: ["targetGrandTotalPaise"],
        message: "A target price cannot be combined with discounts",
      });
  });
export type PricingPreviewRequest = z.infer<typeof pricingPreviewRequestSchema>;

// ---- Pricing results: three audiences ------------------------------------------------------------

export const customerTaxLineSchema = z.strictObject({
  component: gstComponentSchema,
  ruleCode: taxRuleCodeSchema,
  /** Rate of this component (CGST and SGST each carry half the rule rate). */
  rateBps: z.number().int().min(0).max(10_000),
  taxablePaise: minorUnitsSchema,
  amountPaise: minorUnitsSchema,
});

/** TCS is never estimated as money in a quotation: it is collected per receipt (Phase 5). */
export const tcsNoticeSchema = z.strictObject({
  status: z.enum(["NOT_APPLICABLE", "COLLECTED_ON_RECEIPT", "RULE_NOT_CONFIGURED", "DISABLED"]),
  ruleCode: taxRuleCodeSchema.nullable(),
  rateBps: percentBpsSchema.nullable(),
});

/**
 * Input tax credit is never decided by rule flags alone. NOT_APPLICABLE: no supplier tax.
 * NOT_ELIGIBLE: the supplier rule or the customer treatment excludes credit. UNCONFIRMED: credit is
 * possible but unverified; `conditions` lists what is still open. Supplier state conditions use
 * the supplier's VERIFIED GST registration state, never the property location: until supplier
 * registrations exist (Phase 3) every eligible line carries SUPPLIER_STATE_UNVERIFIED and
 * SUPPLIER_STATE_DIFFERS_FROM_REGISTRATION cannot occur. ORC-005 has no CONFIRMED state:
 * confirmation needs the supplier's tax invoice and return data (Phase 5) and CA-approved rules.
 */
export const ITC_CONDITIONS = [
  "CA_APPROVAL_PENDING",
  "SUPPLIER_TAX_INVOICE_UNVERIFIED",
  "SUPPLIER_RETURN_FILING_UNVERIFIED",
  "SUPPLIER_STATE_UNVERIFIED",
  "SUPPLIER_STATE_DIFFERS_FROM_REGISTRATION",
  "BLOCKED_CREDIT_NOT_REVIEWED",
] as const;
export const itcAssessmentSchema = z.strictObject({
  status: z.enum(["NOT_APPLICABLE", "NOT_ELIGIBLE", "UNCONFIRMED"]),
  conditions: z.array(z.enum(ITC_CONDITIONS)),
});

const customerLineFields = {
  id: z.string(),
  category: pricingLineCategorySchema,
  description: z.string(),
  quantity: z.number().int(),
  sellExTaxPaise: minorUnitsSchema,
  customerTax: z.array(customerTaxLineSchema),
  customerTaxPaise: minorUnitsSchema,
  totalPaise: minorUnitsSchema,
};
const salesLineFields = {
  ...customerLineFields,
  /** Selling price before any discount. */
  listPricePaise: minorUnitsSchema,
  lineDiscountPaise: minorUnitsSchema,
  quoteDiscountPaise: minorUnitsSchema,
};
const costingLineFields = {
  ...salesLineFields,
  costCurrency: currencyCodeSchema,
  unitCostMinor: minorUnitsSchema,
  costMinor: minorUnitsSchema,
  fx: fxSnapshotSchema.nullable(),
  supplierTaxRuleCode: taxRuleCodeSchema.nullable(),
  netCostPaise: minorUnitsSchema,
  supplierTaxPaise: minorUnitsSchema,
  /** Supplier tax carried in landed cost: ALL supplier tax while no credit is confirmed. */
  supplierTaxInLandedCostPaise: minorUnitsSchema,
  /** Supplier tax that MAY be creditable once every condition is met; not deducted from cost. */
  potentialItcPaise: minorUnitsSchema,
  itc: itcAssessmentSchema,
  landedCostPaise: minorUnitsSchema,
};
const marginFields = {
  markupPaise: minorUnitsSchema,
  /** Markup on landed cost. */
  markupBps: z.number().int().nullable(),
  marginPaise: minorUnitsSchema,
  /** Margin on selling price ex tax. */
  marginBps: z.number().int().nullable(),
};

const customerTotalsFields = {
  sellExTaxPaise: minorUnitsSchema,
  customerTaxPaise: minorUnitsSchema,
  grandTotalPaise: minorUnitsSchema,
};
const salesTotalsFields = {
  ...customerTotalsFields,
  listPricePaise: minorUnitsSchema,
  discountPaise: minorUnitsSchema,
};
const costingTotalsFields = {
  ...salesTotalsFields,
  netCostPaise: minorUnitsSchema,
  supplierTaxPaise: minorUnitsSchema,
  supplierTaxInLandedCostPaise: minorUnitsSchema,
  potentialItcPaise: minorUnitsSchema,
  landedCostPaise: minorUnitsSchema,
};

export const roundingPolicySchema = z.strictObject({
  mode: z.literal("HALF_AWAY_FROM_ZERO"),
  taxRounding: z.literal("PER_LINE_PER_COMPONENT"),
  gstSplit: z.literal("CGST_SGST_ROUNDED_SEPARATELY"),
  discountAllocation: z.literal("LARGEST_REMAINDER_BY_LINE_ID"),
  fxConversion: z.literal("RATE_AND_BUFFER_SINGLE_ROUNDING"),
  markupBase: z.literal("LANDED_COST"),
  itcTreatment: z.literal("UNCONFIRMED_ITC_INCLUDED_IN_LANDED_COST"),
  targetSolver: z.literal("UNIFORM_MARKUP_PPB_HIGHEST_NOT_EXCEEDING_TARGET"),
});
export type RoundingPolicy = z.infer<typeof roundingPolicySchema>;

export const ruleSnapshotSchema = z.strictObject({
  id: idSchema,
  code: taxRuleCodeSchema,
  taxType: taxTypeSchema,
  side: taxSideSchema,
  rateBps: percentBpsSchema,
  itcPolicy: itcPolicySchema,
  valuationMethod: valuationMethodSchema,
  posMethod: posMethodSchema.nullable(),
  conditions: taxRuleConditionsSchema,
  effectiveFrom: calendarDateSchema,
  effectiveTo: calendarDateSchema.nullable(),
  status: taxRuleStatusSchema,
});

/**
 * Immutable calculation snapshot (D-054). Everything needed to reproduce the result exactly.
 * Phase 4 quotation versions persist it; ORC-005 only returns it.
 */
export const pricingSnapshotSchema = z.strictObject({
  engineVersion: z.string(),
  moneyVersion: z.string(),
  roundingPolicy: roundingPolicySchema,
  quoteDate: calendarDateSchema,
  supplyModel: supplyModelSchema,
  agencyStateCode: stateCodeSchema,
  /** The default GST registration whose period covered the quote date. */
  gstRegistrationId: idSchema,
  customerStateCode: stateCodeSchema.nullable(),
  tcs: tcsNoticeSchema,
  fx: z.array(fxSnapshotSchema),
  rules: z.array(ruleSnapshotSchema),
  /** True while any rule used is not APPROVED by the CA: figures are estimates. */
  estimate: z.boolean(),
  /** sha256 of the canonical inputs (request + resolved rules, rates and settings). */
  inputHash: z.string().regex(/^[0-9a-f]{64}$/),
});
export type PricingSnapshot = z.infer<typeof pricingSnapshotSchema>;

/**
 * Target price ("all-inclusive ₹X"). Guarantee: achieved ≤ requested, and achieved is the highest
 * grand total reachable with one uniform markup ratio (parts per 10^9 of landed cost) that does not
 * exceed the request. `exact` is false when no ratio hits it (rounding steps, slab jumps).
 */
const targetSchema = z.strictObject({
  requestedGrandTotalPaise: minorUnitsSchema,
  achievedGrandTotalPaise: minorUnitsSchema,
  /** requested − achieved, never negative. */
  differencePaise: nonNegativeMinorUnitsSchema,
  exact: z.boolean(),
  /** The markup ratio found is negative: the price is below landed cost. */
  belowLandedCost: z.boolean(),
});

export const pricingWarningSchema = z.strictObject({
  code: z.enum([
    "ESTIMATE_RULES_NOT_APPROVED",
    "SELLING_BELOW_COST",
    "TARGET_NOT_EXACT",
    "PLACE_OF_SUPPLY_DEFAULTED_TO_AGENCY_STATE",
    "ITC_UNCONFIRMED",
  ]),
  lineId: z.string().nullable(),
});

export const customerPricingViewSchema = z.strictObject({
  lines: z.array(z.strictObject(customerLineFields)),
  taxSummary: z.array(customerTaxLineSchema),
  totals: z.strictObject(customerTotalsFields),
  tcs: tcsNoticeSchema,
  estimate: z.boolean(),
});
export const salesPricingViewSchema = z.strictObject({
  lines: z.array(z.strictObject(salesLineFields)),
  taxSummary: z.array(customerTaxLineSchema),
  totals: z.strictObject(salesTotalsFields),
  tcs: tcsNoticeSchema,
  estimate: z.boolean(),
});
/** Full costing view: costs, selling side, markup and margin. Needs sensitive.margins. */
export const costingWithMarginsPricingViewSchema = z.strictObject({
  lines: z.array(z.strictObject({ ...costingLineFields, ...marginFields })),
  taxSummary: z.array(customerTaxLineSchema),
  totals: z.strictObject({ ...costingTotalsFields, ...marginFields }),
  tcs: tcsNoticeSchema,
  estimate: z.boolean(),
  warnings: z.array(pricingWarningSchema),
  target: targetSchema.nullable(),
  snapshot: pricingSnapshotSchema,
});

/**
 * Supplier-cost view for callers with sensitive.supplier_costs but WITHOUT sensitive.margins.
 * It carries only the cost side. Any selling-side figure (selling price, discount, customer tax,
 * total) together with landed cost would let the reader compute the margin exactly
 * (margin = sellExTax − landedCost), so none is included. Snapshot rules and FX are cost inputs.
 */
const supplierCostLineFields = {
  id: z.string(),
  category: pricingLineCategorySchema,
  description: z.string(),
  quantity: z.number().int(),
  costCurrency: currencyCodeSchema,
  unitCostMinor: minorUnitsSchema,
  costMinor: minorUnitsSchema,
  fx: fxSnapshotSchema.nullable(),
  supplierTaxRuleCode: taxRuleCodeSchema.nullable(),
  netCostPaise: minorUnitsSchema,
  supplierTaxPaise: minorUnitsSchema,
  supplierTaxInLandedCostPaise: minorUnitsSchema,
  potentialItcPaise: minorUnitsSchema,
  itc: itcAssessmentSchema,
  landedCostPaise: minorUnitsSchema,
};
export const supplierCostPricingViewSchema = z.strictObject({
  lines: z.array(z.strictObject(supplierCostLineFields)),
  totals: z.strictObject({
    netCostPaise: minorUnitsSchema,
    supplierTaxPaise: minorUnitsSchema,
    supplierTaxInLandedCostPaise: minorUnitsSchema,
    potentialItcPaise: minorUnitsSchema,
    landedCostPaise: minorUnitsSchema,
  }),
  estimate: z.boolean(),
  warnings: z.array(pricingWarningSchema),
  snapshot: pricingSnapshotSchema.omit({ tcs: true }),
});
/**
 * Value-carrying selling-side keys that must never appear in the supplier-cost view (tests scan for
 * them recursively). Policy names in the snapshot (e.g. roundingPolicy.markupBase) carry no amount.
 */
export const SELLING_SIDE_KEY_PATTERN =
  /^(sellExTaxPaise|listPricePaise|lineDiscountPaise|quoteDiscountPaise|discountPaise|customerTax|customerTaxPaise|taxSummary|totalPaise|grandTotalPaise|markupPaise|markupBps|marginPaise|marginBps|target|tcs)$/;
export type CustomerPricingView = z.infer<typeof customerPricingViewSchema>;
export type SalesPricingView = z.infer<typeof salesPricingViewSchema>;
export type SupplierCostPricingView = z.infer<typeof supplierCostPricingViewSchema>;
export type CostingWithMarginsPricingView = z.infer<typeof costingWithMarginsPricingViewSchema>;

/**
 * Field names that must never appear in a sales- or customer-facing pricing response
 * (used by contract and API tests as a recursive key scan).
 */
export const PRICING_INTERNAL_KEY_PATTERN =
  /(cost|supplier|landed|markup|margin|creditable|itc|fx|snapshot|warning|net)/i;

/** Field-error codes the pricing endpoints return (400 VALIDATION_FAILED). */
export const PRICING_ERROR_CODES = [
  "amount_out_of_range",
  "fx_rate_missing",
  "fx_rate_unused",
  "tax_rule_missing",
  "tax_rule_ambiguous",
  "tax_rule_wrong_side",
  "discount_exceeds_price",
  "place_of_supply_unknown",
  "gst_registration_missing",
  "slab_needs_unit_days",
  "supply_model_missing",
  "target_needs_cost",
  "target_not_supported",
  "invalid_rate",
] as const;
export type PricingErrorCode = (typeof PRICING_ERROR_CODES)[number];
