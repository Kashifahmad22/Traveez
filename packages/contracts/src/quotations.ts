/**
 * QUO-001: quotation engine — creation, pricing and versions (D-021, D-024, D-026, D-055, D-076).
 * Orchestrator-owned.
 *
 *   GET  /quotations?enquiryId=…                   [quotations.view]    → quotationListResultSchema
 *   POST /quotations                               [quotations.create]  → detail (201)
 *   GET  /quotations/:id                           [quotations.view]    → detail (audience by keys)
 *   GET  /quotations/:id/versions/:versionNo       [quotations.view]    → version (audience by keys)
 *   GET  /quotations/:id/versions/:versionNo/customer-view
 *                                                  [quotations.view]    → quotationCustomerViewSchema
 *   PUT  /quotations/:id/draft/pricing             [quotations.edit]    → detail (+ every cost key, below)
 *   PATCH /quotations/:id/draft/content            [quotations.edit]    → detail
 *   POST /quotations/:id/finalize                  [quotations.edit]    → detail
 *   POST /quotations/:id/approve | /reject         [quotations.approve] → detail
 *   POST /quotations/:id/revise                    [quotations.edit]    → detail (new DRAFT version)
 *
 * Model: one Quotation per itinerary option (D-024), numbered per organisation ("Q-2026-0001"), with
 * numbered QuotationVersions. Only the newest version may be DRAFT; it is the only one that changes.
 * Finalize re-prices on the server at today's date, stores the engine result, the pricing snapshot
 * and a cost-free snapshot of the itinerary, and locks the version (immutable from then on). Revise
 * copies the newest non-DRAFT version into a new DRAFT; earlier versions are never altered.
 *
 * States (subset of D-021 for this milestone): DRAFT → finalize → APPROVED, or PENDING_APPROVAL when
 * approval reasons exist (DISCOUNT_ABOVE_LIMIT: total discount above the finalizer's maxDiscountBps;
 * BELOW_MARGIN_FLOOR: margin below the organisation floor) → approve → APPROVED | reject → REJECTED.
 * SENT / ACCEPTED / DECLINED / EXPIRED / SUPERSEDED come with sharing (QUO-002+).
 *
 * Access: a quotation is a scoped record (owner = creator; `quotations.*` record scope) and the caller
 * must also see its enquiry under `enquiries.view`; otherwise the identical 404.
 *
 * Audiences (D-026, D-055), chosen only from the caller's sensitive keys, never from the request:
 *   - COSTING: `sensitive.supplier_costs` + `sensitive.hotel_rates` + `sensitive.transport_costs` +
 *     `sensitive.margins` → line cost inputs and the costing-with-margins pricing view.
 *   - SALES: everyone else → descriptions, selling prices, discounts, tax, totals and approval reasons
 *     (never the floor value); no cost, supplier, markup, margin, FX or snapshot keys at all.
 *   Holders of only some cost keys get SALES (narrower than EMPLOYEE_ACCESS §6 category filtering,
 *   which is deferred: per-line costs beside per-line selling prices would reveal margin, D-055).
 *   PUT draft/pricing (the request carries costs) needs the COSTING key set → else 403.
 *   The customer view (finalized versions only) is the customer-facing model for the PDF.
 *
 * Rules: archived enquiry/customer or archived itinerary → 422 `enquiry_archived` /
 * `itinerary_archived` for create, pricing, finalize and revise; one quotation per itinerary →
 * 422 `quotation_exists`; writing a non-DRAFT version → 422 `version_locked`; finalize with an
 * unpriced line → 422 `pricing_incomplete`; revise while a DRAFT exists → 422 `draft_exists`;
 * approve/reject outside PENDING_APPROVAL → 422 `not_pending_approval`.
 * QUO-003 (D-088): while the organisation's `forbidSelfApproval` is on (default), the employee who
 * finalised the version cannot approve it → 422 `self_approval_forbidden`, and `approve` is absent
 * from their `allowedActions`; rejecting (withdrawing) it stays allowed. The owner is exempt. Engine errors are 400 field
 * errors with PRICING_ERROR_CODES. Every write carries `expectedVersion` (409 when stale) and is
 * audited in the same transaction. Money is integer paise strings; tax comes only from TaxRule data
 * and is flagged `estimate` until CA-approved; production invoicing stays off.
 */
import { z } from "zod";
import { bookingNumberSchema, bookingStatusSchema } from "./booking-status.js";
import { calendarDateSchema, idSchema, instantSchema } from "./common.js";
import type { CrmRoute } from "./crm.js";
import { employeeRefSchema, phoneE164Schema } from "./customers.js";
import { itineraryDetailSchema } from "./itineraries.js";
import { minorUnitsSchema, moneySchema, nonNegativeMinorUnitsSchema } from "./money.js";
import {
  costingWithMarginsPricingViewSchema,
  customerPricingViewSchema,
  discountSchema,
  markupSchema,
  pricingLineCategorySchema,
  salesPricingViewSchema,
  stateCodeSchema,
  supplyModelSchema,
  taxRuleCodeSchema,
} from "./pricing.js";

export const QUOTATION_STATES = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "REJECTED"] as const;
export const quotationStateSchema = z.enum(QUOTATION_STATES);
export const APPROVAL_REASONS = ["DISCOUNT_ABOVE_LIMIT", "BELOW_MARGIN_FLOOR"] as const;
export const QUOTATION_ALLOWED_ACTIONS = [
  "price",
  "edit_content",
  "finalize",
  "approve",
  "reject",
  "revise",
] as const;
export const QUOTATION_BUSINESS_RULE_CODES = [
  "enquiry_archived",
  "itinerary_archived",
  "quotation_exists",
  "version_locked",
  "pricing_incomplete",
  "draft_exists",
  "not_pending_approval",
  // QUO-002 (D-077)
  "version_not_approved",
  "not_latest_approved",
  "quotation_expired",
  "pdf_required",
  "phone_not_on_customer",
  "no_customer_phone",
  "share_already_marked",
  // QUO-003 (D-088)
  "self_approval_forbidden",
] as const;
export const MAX_QUOTATION_LINES = 200;

const expectedVersion = z.number().int().min(1);
const comment = z.string().trim().min(5).max(1000);
const longText = z.string().trim().min(1).max(8000);
const lines = z.array(z.string().trim().min(1).max(300)).max(30);

// ---- Requests --------------------------------------------------------------------------------------

/** Lines are pre-filled from the itinerary (hotel stays, vehicles, activities), unpriced. */
export const createQuotationRequestSchema = z.strictObject({ itineraryId: idSchema });

/** Cost-side inputs of one line (COSTING audience only). */
export const quotationLinePricingInputSchema = z.strictObject({
  category: pricingLineCategorySchema,
  description: z.string().trim().min(1).max(300),
  quantity: z.number().int().min(1).max(1_000_000),
  unitCost: moneySchema.refine((m) => !m.amountMinor.startsWith("-"), {
    error: "Cost must not be negative",
  }),
  supplierTaxRuleCode: taxRuleCodeSchema.nullable().default(null),
  supplierPriceIncludesTax: z.boolean().default(false),
  markup: markupSchema,
  discount: discountSchema.optional(),
  unitDays: z.number().int().min(1).max(1_000_000).optional(),
  propertyStateCode: stateCodeSchema.optional(),
});
export type QuotationLinePricingInput = z.infer<typeof quotationLinePricingInputSchema>;

/** Replaces the DRAFT's lines and pricing options; the server prices them at once. */
export const replaceDraftPricingRequestSchema = z.strictObject({
  expectedVersion,
  supplyModel: supplyModelSchema.optional(),
  isOverseasPackage: z.boolean().default(false),
  lines: z.array(quotationLinePricingInputSchema).min(1).max(MAX_QUOTATION_LINES),
  quoteDiscount: discountSchema.optional(),
  targetGrandTotalPaise: nonNegativeMinorUnitsSchema.optional(),
});
export type ReplaceDraftPricingRequest = z.infer<typeof replaceDraftPricingRequestSchema>;

/** Customer-facing text of the DRAFT (any audience). Inclusions/exclusions default from the itinerary. */
export const updateDraftContentRequestSchema = z.strictObject({
  expectedVersion,
  validUntil: calendarDateSchema.nullable().optional(),
  inclusions: lines.optional(),
  exclusions: lines.optional(),
  termsText: longText.nullable().optional(),
  paymentTermsText: longText.nullable().optional(),
  notesToCustomer: longText.nullable().optional(),
});

export const finalizeQuotationRequestSchema = z.strictObject({ expectedVersion });
export const approveQuotationRequestSchema = z.strictObject({
  expectedVersion,
  comment: comment.optional(),
});
export const rejectQuotationRequestSchema = z.strictObject({ expectedVersion, comment });
export const reviseQuotationRequestSchema = z.strictObject({ expectedVersion });

export const quotationListQuerySchema = z.strictObject({ enquiryId: idSchema });

// ---- Views -----------------------------------------------------------------------------------------

const contentFields = {
  validUntil: calendarDateSchema.nullable(),
  inclusions: z.array(z.string()),
  exclusions: z.array(z.string()),
  termsText: z.string().nullable(),
  paymentTermsText: z.string().nullable(),
  notesToCustomer: z.string().nullable(),
};

const versionMetaFields = {
  versionNo: z.number().int().min(1),
  state: quotationStateSchema,
  quoteDate: calendarDateSchema.nullable(),
  approvalReasons: z.array(z.enum(APPROVAL_REASONS)),
  decisionComment: z.string().nullable(),
  createdAt: instantSchema,
  finalizedAt: instantSchema.nullable(),
  decidedAt: instantSchema.nullable(),
  ...contentFields,
};

/** SALES line: what is being sold, never what it costs. */
export const quotationSalesLineSchema = z.strictObject({
  id: idSchema,
  category: pricingLineCategorySchema,
  description: z.string(),
  quantity: z.number().int(),
  priced: z.boolean(),
});
/** COSTING line: the sales line plus its cost-side inputs (null until priced). */
export const quotationCostingLineSchema = quotationSalesLineSchema.extend({
  pricingInput: quotationLinePricingInputSchema.nullable(),
});

export const quotationSalesVersionSchema = z.strictObject({
  audience: z.literal("SALES"),
  ...versionMetaFields,
  lines: z.array(quotationSalesLineSchema),
  /** Null until every line is priced. */
  pricing: salesPricingViewSchema.nullable(),
});
export const quotationCostingVersionSchema = z.strictObject({
  audience: z.literal("COSTING"),
  ...versionMetaFields,
  lines: z.array(quotationCostingLineSchema),
  supplyModel: supplyModelSchema.nullable(),
  isOverseasPackage: z.boolean(),
  quoteDiscount: discountSchema.nullable(),
  targetGrandTotalPaise: nonNegativeMinorUnitsSchema.nullable(),
  pricing: costingWithMarginsPricingViewSchema.nullable(),
});
export const quotationVersionSchema = z.discriminatedUnion("audience", [
  quotationSalesVersionSchema,
  quotationCostingVersionSchema,
]);
export type QuotationVersion = z.infer<typeof quotationVersionSchema>;

export const quotationVersionRefSchema = z.strictObject({
  versionNo: z.number().int().min(1),
  state: quotationStateSchema,
  createdAt: instantSchema,
  finalizedAt: instantSchema.nullable(),
});

export const quotationSummarySchema = z.strictObject({
  id: idSchema,
  number: z.string().regex(/^Q-\d{4}-\d{4,}$/),
  enquiryId: idSchema,
  itineraryId: idSchema,
  itineraryOptionNo: z.number().int().min(1),
  itineraryTitle: z.string(),
  state: quotationStateSchema,
  currentVersionNo: z.number().int().min(1),
  /** Selling total of the newest version; null while unpriced. */
  grandTotalPaise: minorUnitsSchema.nullable(),
  updatedAt: instantSchema,
});
export type QuotationSummary = z.infer<typeof quotationSummarySchema>;

// ---- PDF and manual WhatsApp sharing (QUO-002, D-077) ---------------------------------------------

/** Layout version of the stored PDF; a new layout makes a new PDF row, never a changed one. */
export const QUOTATION_PDF_TEMPLATE_VERSION = "quotation-pdf/1";

/** A stored PDF of one APPROVED version (immutable; the bytes are served by GET .../pdf only). */
export const quotationPdfSchema = z.strictObject({
  versionNo: z.number().int().min(1),
  templateVersion: z.string().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  sizeBytes: z.number().int().min(1),
  createdAt: instantSchema,
  createdBy: employeeRefSchema,
});
export type QuotationPdf = z.infer<typeof quotationPdfSchema>;

/** POST .../pdf: the stored PDF; `created` is false when it already existed (idempotent). */
export const generateQuotationPdfResultSchema = z.strictObject({
  pdf: quotationPdfSchema,
  created: z.boolean(),
});

/**
 * Status of a manual share. There is no delivery status: click-to-chat gives no delivery or read
 * receipt. LINK_GENERATED = the app built a wa.me link for the employee (not proof it was opened or
 * sent). MARKED_SHARED = the employee says they sent the PDF (self-reported, not delivery).
 * DELIVERED/READ come only with the official WhatsApp Business API.
 */
export const QUOTATION_SHARE_STATUSES = ["LINK_GENERATED", "MARKED_SHARED"] as const;
export const quotationShareStatusSchema = z.enum(QUOTATION_SHARE_STATUSES);

export const QUOTATION_WHATSAPP_ATTACH_NOTICE =
  "WhatsApp opens with the message only: click-to-chat cannot attach files. Download the PDF, attach it in the chat yourself, then send.";

export const quotationShareSchema = z.strictObject({
  id: idSchema,
  versionNo: z.number().int().min(1),
  channel: z.literal("WHATSAPP"),
  method: z.literal("MANUAL_CLICK_TO_CHAT"),
  /** Masked (country code and last four digits); the full number is never listed. */
  recipientPhoneMasked: z.string(),
  status: quotationShareStatusSchema,
  createdAt: instantSchema,
  createdBy: employeeRefSchema,
  markedSharedAt: instantSchema.nullable(),
  markedSharedBy: employeeRefSchema.nullable(),
});
export type QuotationShare = z.infer<typeof quotationShareSchema>;

export const quotationShareListSchema = z.strictObject({ items: z.array(quotationShareSchema) });

/** POST .../shares/whatsapp. Default recipient: the customer's primary number. */
export const createWhatsappShareRequestSchema = z.strictObject({
  phoneE164: phoneE164Schema.optional(),
});

export const whatsappShareResultSchema = z.strictObject({
  share: quotationShareSchema,
  waLink: z.string().regex(/^https:\/\/wa\.me\/[0-9]{6,15}\?text=/),
  message: z.string(),
  attachmentNotice: z.string(),
});
export type WhatsappShareResult = z.infer<typeof whatsappShareResultSchema>;

/** POST .../shares/:shareId/mark-shared answers with the updated share. */
export const markShareSharedResultSchema = quotationShareSchema;

/**
 * Sharing state of the quotation: the latest APPROVED version (only it may be shared, D-077), its
 * validity, its stored PDF and whether the caller may share it now. Null when nothing is approved.
 */
export const quotationSharingSchema = z.strictObject({
  versionNo: z.number().int().min(1),
  validUntil: calendarDateSchema.nullable(),
  expired: z.boolean(),
  pdf: quotationPdfSchema.nullable(),
  canShare: z.boolean(),
});

/** Expired = the validity date is before today (Asia/Kolkata). No date = never expires. */
export function isQuotationExpired(validUntil: string | null, today: string): boolean {
  return validUntil !== null && validUntil < today;
}

/** https://wa.me/<digits>?text=<message>. Only for E.164 numbers. */
export function whatsappClickToChatLink(phoneE164: string, message: string): string {
  if (!/^\+[1-9][0-9]{5,14}$/.test(phoneE164)) throw new Error("not an E.164 number");
  return `https://wa.me/${phoneE164.slice(1)}?text=${encodeURIComponent(message)}`;
}

const DIAL_CODES = [
  "1",
  "7",
  "20",
  "27",
  "30",
  "31",
  "32",
  "33",
  "34",
  "39",
  "44",
  "49",
  "61",
  "64",
  "65",
  "66",
  "81",
  "86",
  "91",
  "92",
  "94",
  "960",
  "971",
  "977",
];

/** +919876543210 → +91******3210 (country code from a short list, else the first digit). */
export function maskPhone(phoneE164: string): string {
  const digits = phoneE164.slice(1);
  const cc =
    [...DIAL_CODES].sort((a, b) => b.length - a.length).find((c) => digits.startsWith(c)) ??
    digits.slice(0, 1);
  return `+${cc}******${digits.slice(-4)}`;
}

/**
 * BOOK-001 (D-078): the booking made from this quotation (the live one, else the newest cancelled one)
 * and whether the caller may record the customer's acceptance of the latest approved version and convert
 * it now (`sharing.versionNo`). The booking itself still needs bookings.view scope to open.
 */
export const quotationConversionSchema = z.strictObject({
  canConvert: z.boolean(),
  booking: z
    .strictObject({
      id: idSchema,
      number: bookingNumberSchema,
      status: bookingStatusSchema,
      versionNo: z.number().int().min(1),
    })
    .nullable(),
});

export const quotationDetailSchema = quotationSummarySchema.extend({
  customerId: idSchema,
  owner: employeeRefSchema,
  createdAt: instantSchema,
  version: z.number().int().min(1),
  allowedActions: z.array(z.enum(QUOTATION_ALLOWED_ACTIONS)),
  versions: z.array(quotationVersionRefSchema),
  current: quotationVersionSchema,
  sharing: quotationSharingSchema.nullable(),
  conversion: quotationConversionSchema,
});
export type QuotationDetail = z.infer<typeof quotationDetailSchema>;

export const quotationListResultSchema = z.strictObject({
  items: z.array(quotationSummarySchema),
});

/**
 * Customer-facing model of one APPROVED version (the PDF is rendered from it, D-077). Itinerary content is the
 * cost-free snapshot taken at finalize; pricing is the customer pricing view.
 */
export const quotationCustomerViewSchema = z.strictObject({
  number: z.string(),
  versionNo: z.number().int().min(1),
  quoteDate: calendarDateSchema,
  customerName: z.string(),
  itinerary: itineraryDetailSchema.pick({
    title: true,
    destinations: true,
    travelStart: true,
    travelEnd: true,
    nights: true,
    adults: true,
    childAges: true,
    infants: true,
    summary: true,
    days: true,
  }),
  ...contentFields,
  pricing: customerPricingViewSchema,
});
export type QuotationCustomerView = z.infer<typeof quotationCustomerViewSchema>;

/**
 * Keys that must never appear in SALES or customer responses (tests scan recursively). Extends
 * PRICING_INTERNAL_KEY_PATTERN with the quotation's own cost-side names.
 */
export const QUOTATION_SALES_FORBIDDEN_KEY =
  /(cost|supplier|landed|markup|margin|creditable|itc|fx|snapshot|warning|net|pricingInput|supplyModel|floor|profit|commission)/i;

// ---- Routes ----------------------------------------------------------------------------------------

export const QUOTATION_ROUTES: readonly CrmRoute[] = Object.freeze([
  { method: "GET", path: "/quotations", permission: "quotations.view" },
  { method: "POST", path: "/quotations", permission: "quotations.create" },
  { method: "GET", path: "/quotations/:id", permission: "quotations.view" },
  { method: "GET", path: "/quotations/:id/versions/:versionNo", permission: "quotations.view" },
  {
    method: "GET",
    path: "/quotations/:id/versions/:versionNo/customer-view",
    permission: "quotations.view",
  },
  { method: "PUT", path: "/quotations/:id/draft/pricing", permission: "quotations.edit" },
  { method: "PATCH", path: "/quotations/:id/draft/content", permission: "quotations.edit" },
  { method: "POST", path: "/quotations/:id/finalize", permission: "quotations.edit" },
  { method: "POST", path: "/quotations/:id/approve", permission: "quotations.approve" },
  { method: "POST", path: "/quotations/:id/reject", permission: "quotations.approve" },
  { method: "POST", path: "/quotations/:id/revise", permission: "quotations.edit" },
  // QUO-002 (D-077)
  {
    method: "POST",
    path: "/quotations/:id/versions/:versionNo/pdf",
    permission: "quotations.view",
  },
  { method: "GET", path: "/quotations/:id/versions/:versionNo/pdf", permission: "quotations.view" },
  { method: "GET", path: "/quotations/:id/shares", permission: "quotations.view" },
  {
    method: "POST",
    path: "/quotations/:id/versions/:versionNo/shares/whatsapp",
    permission: "quotations.edit",
  },
  {
    method: "POST",
    path: "/quotations/:id/shares/:shareId/mark-shared",
    permission: "quotations.edit",
  },
]);
