import type {
  CostingWithMarginsPricingView,
  QuotationDetail,
  QuotationPdf,
  QuotationShare,
  QuotationSummary,
  QuotationVersion,
  SalesPricingView,
} from "@ghar/contracts";
import type { WhatsappShareResult } from "@/features/quotations/api/quotations-api";
import { QUOTATION_WHATSAPP_ATTACH_NOTICE } from "@ghar/contracts";
import { ENQUIRY_ONE } from "./enquiry-fixtures";
import { IDS } from "./fixtures";
import { uid } from "./admin-fixtures";
import { CUSTOMER_ONE } from "./customer-fixtures";
import { ITINERARY_ONE } from "./itinerary-fixtures";

export const QUOTATION_ONE = uid(0x7001);
export const QUOTATION_TWO = uid(0x7002);
export const LINE_HOTEL = uid(0x7201);
export const LINE_VEHICLE = uid(0x7202);
export const SHARE_ONE = uid(0x7301);
export const SHARE_TWO = uid(0x7302);
export const PHONE_ALTERNATE = "+919811122233";
export const PDF_SHA256 = "a".repeat(64);
export const INPUT_HASH = "b".repeat(64);
export const QUOTATION_NUMBER = "Q-2026-0001";
export const TEST_TIME = "2026-12-08T10:00:00.000Z";
export const RULE_CODE = "GST_TOUR_18";

const salesLines = [
  {
    id: LINE_HOTEL,
    category: "HOTEL" as const,
    description: "Hotel stay, Goa beach resort",
    quantity: 4,
    priced: true,
  },
  {
    id: LINE_VEHICLE,
    category: "TRANSPORT" as const,
    description: "Sedan with driver",
    quantity: 1,
    priced: true,
  },
];

export function quotationSummary(overrides: Partial<QuotationSummary> = {}): QuotationSummary {
  return {
    id: QUOTATION_ONE,
    number: QUOTATION_NUMBER,
    enquiryId: ENQUIRY_ONE,
    itineraryId: ITINERARY_ONE,
    itineraryOptionNo: 1,
    itineraryTitle: "Goa weekend",
    state: "APPROVED",
    currentVersionNo: 1,
    grandTotalPaise: "1200000",
    updatedAt: TEST_TIME,
    ...overrides,
  };
}

export function salesPricing(): SalesPricingView {
  return {
    lines: [
      {
        id: LINE_HOTEL,
        category: "HOTEL",
        description: "Hotel stay, Goa beach resort",
        quantity: 4,
        sellExTaxPaise: "1200000",
        customerTax: [],
        customerTaxPaise: "0",
        totalPaise: "1200000",
        listPricePaise: "1200000",
        lineDiscountPaise: "0",
        quoteDiscountPaise: "0",
      },
    ],
    taxSummary: [],
    totals: {
      sellExTaxPaise: "1200000",
      customerTaxPaise: "0",
      grandTotalPaise: "1200000",
      listPricePaise: "1200000",
      discountPaise: "0",
    },
    tcs: { status: "NOT_APPLICABLE", ruleCode: null, rateBps: null },
    estimate: true,
  };
}

export function costingPricing(): CostingWithMarginsPricingView {
  const roundingPolicy = {
    mode: "HALF_AWAY_FROM_ZERO" as const,
    taxRounding: "PER_LINE_PER_COMPONENT" as const,
    gstSplit: "CGST_SGST_ROUNDED_SEPARATELY" as const,
    discountAllocation: "LARGEST_REMAINDER_BY_LINE_ID" as const,
    fxConversion: "RATE_AND_BUFFER_SINGLE_ROUNDING" as const,
    markupBase: "LANDED_COST" as const,
    itcTreatment: "UNCONFIRMED_ITC_INCLUDED_IN_LANDED_COST" as const,
    targetSolver: "UNIFORM_MARKUP_PPB_HIGHEST_NOT_EXCEEDING_TARGET" as const,
  };
  return {
    lines: [
      {
        id: LINE_HOTEL,
        category: "HOTEL",
        description: "Hotel stay, Goa beach resort",
        quantity: 4,
        sellExTaxPaise: "1200000",
        customerTax: [],
        customerTaxPaise: "0",
        totalPaise: "1200000",
        listPricePaise: "1200000",
        lineDiscountPaise: "0",
        quoteDiscountPaise: "0",
        costCurrency: "INR",
        unitCostMinor: "250000",
        costMinor: "1000000",
        fx: null,
        supplierTaxRuleCode: null,
        netCostPaise: "1000000",
        supplierTaxPaise: "0",
        supplierTaxInLandedCostPaise: "0",
        potentialItcPaise: "0",
        itc: { status: "NOT_APPLICABLE", conditions: [] },
        landedCostPaise: "1000000",
        markupPaise: "200000",
        markupBps: 2000,
        marginPaise: "200000",
        marginBps: 1666,
      },
    ],
    taxSummary: [],
    totals: {
      sellExTaxPaise: "1200000",
      customerTaxPaise: "0",
      grandTotalPaise: "1200000",
      listPricePaise: "1200000",
      discountPaise: "0",
      netCostPaise: "1000000",
      supplierTaxPaise: "0",
      supplierTaxInLandedCostPaise: "0",
      potentialItcPaise: "0",
      landedCostPaise: "1000000",
      markupPaise: "200000",
      markupBps: 2000,
      marginPaise: "200000",
      marginBps: 1666,
    },
    tcs: { status: "NOT_APPLICABLE", ruleCode: null, rateBps: null },
    estimate: true,
    warnings: [{ code: "ESTIMATE_RULES_NOT_APPROVED", lineId: null }],
    target: null,
    snapshot: {
      engineVersion: "orc-005",
      moneyVersion: "1",
      roundingPolicy,
      quoteDate: "2026-12-08",
      supplyModel: "TOUR_PACKAGE_NO_ITC",
      agencyStateCode: "27",
      gstRegistrationId: IDS.department,
      customerStateCode: "27",
      tcs: { status: "NOT_APPLICABLE", ruleCode: null, rateBps: null },
      fx: [],
      rules: [],
      estimate: true,
      inputHash: INPUT_HASH,
    },
  };
}

const versionBase = {
  versionNo: 1,
  state: "APPROVED" as const,
  quoteDate: "2026-12-08",
  approvalReasons: [] as ("DISCOUNT_ABOVE_LIMIT" | "BELOW_MARGIN_FLOOR")[],
  decisionComment: null,
  createdAt: TEST_TIME,
  finalizedAt: TEST_TIME,
  decidedAt: null,
  validUntil: "2027-01-31",
  inclusions: ["Breakfast daily", "Airport transfers"],
  exclusions: ["Personal expenses"],
  termsText: "Rates subject to availability at booking.",
  paymentTermsText: "30% advance, balance 7 days before travel.",
  notesToCustomer: "Thank you for choosing us.",
};

/** SALES view of an approved version (the default test payload). */
export function salesVersion(overrides: Partial<QuotationVersion> = {}): QuotationVersion {
  return {
    ...versionBase,
    audience: "SALES",
    lines: salesLines.map((line) => ({ ...line })),
    pricing: salesPricing(),
    ...overrides,
  } as QuotationVersion;
}

/** COSTING view of a draft: unpriced lines, cost inputs empty. */
export function costingDraftVersion(overrides: Record<string, unknown> = {}): QuotationVersion {
  return {
    ...versionBase,
    versionNo: 2,
    state: "DRAFT",
    finalizedAt: null,
    audience: "COSTING",
    lines: salesLines.map((line) => ({ ...line, pricingInput: null })),
    supplyModel: null,
    isOverseasPackage: false,
    quoteDiscount: null,
    targetGrandTotalPaise: null,
    pricing: null,
    ...overrides,
  } as QuotationVersion;
}

/** COSTING view of an approved version with its cost inputs and margins. */
export function costingApprovedVersion(): QuotationVersion {
  return {
    ...versionBase,
    audience: "COSTING",
    lines: [
      {
        id: LINE_HOTEL,
        category: "HOTEL",
        description: "Hotel stay, Goa beach resort",
        quantity: 4,
        priced: true,
        pricingInput: {
          category: "HOTEL",
          description: "Hotel stay, Goa beach resort",
          quantity: 4,
          unitCost: { currency: "INR", amountMinor: "250000" },
          supplierTaxRuleCode: null,
          supplierPriceIncludesTax: false,
          markup: { kind: "bps", bps: 2000 },
        },
      },
    ],
    supplyModel: "TOUR_PACKAGE_NO_ITC",
    isOverseasPackage: false,
    quoteDiscount: null,
    targetGrandTotalPaise: null,
    pricing: costingPricing(),
  } as QuotationVersion;
}

export function quotationDetail(overrides: Partial<QuotationDetail> = {}): QuotationDetail {
  const summary = quotationSummary();
  const current = overrides.current ?? salesVersion();
  return {
    ...summary,
    customerId: CUSTOMER_ONE,
    owner: { employeeId: IDS.employee, name: "Asha Verma" },
    createdAt: TEST_TIME,
    version: 3,
    allowedActions: [],
    versions: [
      {
        versionNo: 1,
        state: "APPROVED",
        createdAt: TEST_TIME,
        finalizedAt: TEST_TIME,
      },
    ],
    current,
    sharing: null,
    conversion: { canConvert: false, booking: null },
    ...overrides,
  };
}

export function quotationPdf(overrides: Partial<QuotationPdf> = {}): QuotationPdf {
  return {
    versionNo: 1,
    templateVersion: "quotation-pdf/1",
    sha256: PDF_SHA256,
    sizeBytes: 2048,
    createdAt: TEST_TIME,
    createdBy: { employeeId: IDS.employee, name: "Asha Verma" },
    ...overrides,
  };
}

export function quotationShare(overrides: Partial<QuotationShare> = {}): QuotationShare {
  return {
    id: SHARE_ONE,
    versionNo: 1,
    channel: "WHATSAPP",
    method: "MANUAL_CLICK_TO_CHAT",
    recipientPhoneMasked: "+91******3210",
    status: "LINK_GENERATED",
    createdAt: TEST_TIME,
    createdBy: { employeeId: IDS.employee, name: "Asha Verma" },
    markedSharedAt: null,
    markedSharedBy: null,
    ...overrides,
  };
}

export function whatsappResult(overrides: Partial<WhatsappShareResult> = {}): WhatsappShareResult {
  const message = `Hello Meera, here is quotation ${QUOTATION_NUMBER} (version 1) for your Goa trip.`;
  return {
    share: quotationShare(),
    waLink: `https://wa.me/919876543210?text=${encodeURIComponent(message)}`,
    message,
    attachmentNotice: QUOTATION_WHATSAPP_ATTACH_NOTICE,
    ...overrides,
  };
}
