/**
 * SUP-1: supplier directory (Supplier Catalogue MVP, D-073). Orchestrator-owned.
 *
 * Category isolation (D-027, EMPLOYEE_ACCESS §4.5) is structural: each supplier family has its own
 * route tree guarded by its own module, and every query filters by the family's categories.
 *   hotel     → HOTEL                                     → /hotel-suppliers    [hotels.*]
 *   transport → TRANSPORT                                 → /transport/vendors  [transport.*]
 *   other     → ACTIVITY, DMC, GUIDE, VISA, INSURANCE, OTHER → /suppliers       [suppliers.*]
 * A supplier of another family is the standard 404 on a family's routes (AC-05, AC-07). Record scope
 * is the caller's scope for the family's key (own = owner or creator, department, all; no supplier
 * assignments in SUP-1, so `assigned` behaves as `own`). Out-of-scope, foreign-organisation and
 * missing ids answer the same 404.
 *
 * Routes, per family base B and module M (all under /api/v1):
 *   GET  B                          [M.view]    → pageResult(supplierSummarySchema)
 *   POST B                          [M.create]  → supplierDetailSchema (201)
 *   GET  B/:id                      [M.view]    → supplierDetailSchema
 *   PATCH B/:id                     [M.edit]    → supplierDetailSchema
 *   POST B/:id/archive | /restore   [M.delete]  → supplierDetailSchema
 *   POST B/:id/gst-verification     [M.approve] → supplierDetailSchema
 *
 * GST (D-056): the registered state is the state of the supplier's GST registration (the GSTIN's
 * first two digits), never the location of a hotel or office. Entered registration data is
 * UNVERIFIED until an employee with M.approve marks it VERIFIED; any change to status, GSTIN or
 * registered state resets it to UNVERIFIED. Only `verifiedGstStateCode` (non-null only while VERIFIED)
 * may feed the pricing engine's supplier-state condition; otherwise lines keep SUPPLIER_STATE_UNVERIFIED.
 *
 * The directory holds no rates, costs, margins, bank or payment data: nothing here needs a
 * `sensitive.*` key. Rates and bank details come with later tasks under their own keys.
 */
import { z } from "zod";
import { idSchema, instantSchema, pageQuerySchema, pageResultSchema } from "./common.js";
import { phoneE164Schema, phoneInputSchema } from "./customers.js";
import type { CrmRoute } from "./crm.js";
import type { Module } from "./permissions.js";
import { gstinSchema, stateCodeSchema } from "./pricing.js";

// ---- Categories and families (D-027) ------------------------------------------------

export const SUPPLIER_CATEGORIES = [
  "HOTEL",
  "TRANSPORT",
  "ACTIVITY",
  "DMC",
  "GUIDE",
  "VISA",
  "INSURANCE",
  "OTHER",
] as const;
export const supplierCategorySchema = z.enum(SUPPLIER_CATEGORIES);
export type SupplierCategory = z.infer<typeof supplierCategorySchema>;

export const SUPPLIER_FAMILIES = ["hotel", "transport", "other"] as const;
export type SupplierFamily = (typeof SUPPLIER_FAMILIES)[number];

export const SUPPLIER_FAMILY_CATEGORIES = {
  hotel: ["HOTEL"],
  transport: ["TRANSPORT"],
  other: ["ACTIVITY", "DMC", "GUIDE", "VISA", "INSURANCE", "OTHER"],
} as const satisfies Record<SupplierFamily, readonly SupplierCategory[]>;

export const SUPPLIER_FAMILY_MODULE = {
  hotel: "hotels",
  transport: "transport",
  other: "suppliers",
} as const satisfies Record<SupplierFamily, Module>;

export const SUPPLIER_FAMILY_BASE = {
  hotel: "/hotel-suppliers",
  transport: "/transport/vendors",
  other: "/suppliers",
} as const satisfies Record<SupplierFamily, string>;

export function supplierFamilyOf(category: SupplierCategory): SupplierFamily {
  if (category === "HOTEL") return "hotel";
  if (category === "TRANSPORT") return "transport";
  return "other";
}

// ---- GST registration (D-056) ---------------------------------------------------------

export const SUPPLIER_GST_STATUSES = ["REGISTERED", "UNREGISTERED", "UNKNOWN"] as const;
export const supplierGstStatusSchema = z.enum(SUPPLIER_GST_STATUSES);
export const GST_VERIFICATION_STATES = ["UNVERIFIED", "VERIFIED"] as const;
export const gstVerificationSchema = z.enum(GST_VERIFICATION_STATES);

export const SUPPLIER_ALLOWED_ACTIONS = ["edit", "archive", "restore", "verify_gst"] as const;
export const SUPPLIER_BUSINESS_RULE_CODES = [
  "already_archived",
  "not_archived",
  "supplier_archived",
  "gst_not_registered",
] as const;
export type SupplierBusinessRuleCode = (typeof SUPPLIER_BUSINESS_RULE_CODES)[number];
/** Validation code when a category does not belong to the route's family (400). */
export const SUPPLIER_CATEGORY_NOT_IN_FAMILY = "category_not_in_family";

// ---- Fields ----------------------------------------------------------------------------

const name = z.string().trim().min(1).max(200);
const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const city = z.string().trim().min(1).max(100);
const country = z.string().regex(/^[A-Z]{2}$/, { error: "Use a 2-letter country code, e.g. IN" });
const notes = z.string().trim().min(1).max(2000);
const reason = z.string().trim().min(5).max(500);
const expectedVersion = z.number().int().min(1);

interface TaxFields {
  country?: string | undefined;
  stateCode?: string | null | undefined;
  gstStatus?: (typeof SUPPLIER_GST_STATUSES)[number] | undefined;
  gstin?: string | null | undefined;
  gstStateCode?: string | null | undefined;
}

/**
 * Cross-field rules, applied to the request and again by the server to the stored values merged with
 * a PATCH. REGISTERED needs an Indian supplier with a GSTIN and a registered state equal to the
 * GSTIN's state; GSTIN and registered state are only for REGISTERED suppliers.
 */
export function supplierTaxIssues(r: TaxFields): { path: string; message: string }[] {
  const issues: { path: string; message: string }[] = [];
  const indian = (r.country ?? "IN") === "IN";
  if (!indian && r.stateCode != null)
    issues.push({ path: "stateCode", message: "Only for Indian suppliers" });
  if (r.gstStatus === "REGISTERED") {
    if (!indian)
      issues.push({ path: "gstStatus", message: "GST registration is for Indian suppliers" });
    if (r.gstin == null)
      issues.push({ path: "gstin", message: "Required for a registered supplier" });
    if (r.gstStateCode == null)
      issues.push({ path: "gstStateCode", message: "Required for a registered supplier" });
    if (r.gstin != null && r.gstStateCode != null && r.gstin.slice(0, 2) !== r.gstStateCode)
      issues.push({ path: "gstStateCode", message: "Must match the GSTIN" });
  } else {
    if (r.gstin != null) issues.push({ path: "gstin", message: "Only for a registered supplier" });
    if (r.gstStateCode != null)
      issues.push({ path: "gstStateCode", message: "Only for a registered supplier" });
  }
  return issues;
}

function checkTax(r: TaxFields, ctx: z.RefinementCtx): void {
  for (const i of supplierTaxIssues(r))
    ctx.addIssue({ code: "custom", path: [i.path], message: i.message });
}

// ---- Requests ----------------------------------------------------------------------------

/**
 * POST B. The creator becomes the owner; the department is the creator's primary department.
 * `category` must belong to the route's family (400 category_not_in_family). GST starts UNVERIFIED.
 */
export const createSupplierRequestSchema = z
  .strictObject({
    category: supplierCategorySchema,
    name,
    legalName: name.optional(),
    contactName: name.optional(),
    phone: phoneInputSchema.optional(),
    whatsapp: phoneInputSchema.optional(),
    email: email.optional(),
    city: city.optional(),
    /** Location state (address). Never used for tax. */
    stateCode: stateCodeSchema.optional(),
    country: country.default("IN"),
    gstStatus: supplierGstStatusSchema.default("UNKNOWN"),
    gstin: gstinSchema.optional(),
    /** State of the GST registration; must equal the GSTIN's first two digits. */
    gstStateCode: stateCodeSchema.optional(),
    notes: notes.optional(),
  })
  .superRefine(checkTax);
export type CreateSupplierRequest = z.infer<typeof createSupplierRequestSchema>;

/**
 * PATCH B/:id. Null clears an optional field; category, owner and verification are not editable
 * here. A change to gstStatus, gstin or gstStateCode resets verification to UNVERIFIED.
 */
export const updateSupplierRequestSchema = z
  .strictObject({
    expectedVersion,
    name: name.optional(),
    legalName: name.nullable().optional(),
    contactName: name.nullable().optional(),
    phone: phoneInputSchema.nullable().optional(),
    whatsapp: phoneInputSchema.nullable().optional(),
    email: email.nullable().optional(),
    city: city.nullable().optional(),
    stateCode: stateCodeSchema.nullable().optional(),
    country: country.optional(),
    gstStatus: supplierGstStatusSchema.optional(),
    gstin: gstinSchema.nullable().optional(),
    gstStateCode: stateCodeSchema.nullable().optional(),
    notes: notes.nullable().optional(),
  })
  .refine((r) => Object.keys(r).some((k) => k !== "expectedVersion"), {
    error: "Nothing to update",
  });
export type UpdateSupplierRequest = z.infer<typeof updateSupplierRequestSchema>;

export const archiveSupplierRequestSchema = z.strictObject({ reason });
export const restoreSupplierRequestSchema = z.strictObject({ reason });

/**
 * POST B/:id/gst-verification [M.approve]. `verified: true` needs gstStatus REGISTERED (422
 * gst_not_registered); `false` withdraws a verification. Archived suppliers refuse (422).
 */
export const supplierGstVerificationRequestSchema = z.strictObject({
  expectedVersion,
  verified: z.boolean(),
  reason,
});

// ---- Views ------------------------------------------------------------------------------

const employeeRef = z.strictObject({ employeeId: idSchema, name: z.string().min(1) });

/** List row. */
export const supplierSummarySchema = z.strictObject({
  id: idSchema,
  category: supplierCategorySchema,
  name: z.string().min(1),
  contactName: z.string().nullable(),
  phoneE164: phoneE164Schema.nullable(),
  city: z.string().nullable(),
  gstStatus: supplierGstStatusSchema,
  gstVerification: gstVerificationSchema,
  owner: employeeRef,
  archived: z.boolean(),
  updatedAt: instantSchema,
});
export type SupplierSummary = z.infer<typeof supplierSummarySchema>;

export const supplierDetailSchema = supplierSummarySchema.extend({
  legalName: z.string().nullable(),
  whatsappE164: phoneE164Schema.nullable(),
  email: z.string().nullable(),
  stateCode: z.string().nullable(),
  country: z.string(),
  gstin: z.string().nullable(),
  gstStateCode: z.string().nullable(),
  /** The registered state only while VERIFIED; the only state the pricing engine may use (D-056). */
  verifiedGstStateCode: z.string().nullable(),
  gstVerifiedAt: instantSchema.nullable(),
  gstVerifiedBy: employeeRef.nullable(),
  notes: z.string().nullable(),
  departmentId: idSchema.nullable(),
  createdAt: instantSchema,
  version: z.number().int().min(1),
  allowedActions: z.array(z.enum(SUPPLIER_ALLOWED_ACTIONS)),
});
export type SupplierDetail = z.infer<typeof supplierDetailSchema>;

export const SUPPLIER_SORTS = ["name", "-updatedAt"] as const;

/** `category` outside the route's family returns an empty page (no error, nothing disclosed). */
export const supplierListQuerySchema = pageQuerySchema.extend({
  q: z.string().trim().min(1).max(100).optional(),
  category: supplierCategorySchema.optional(),
  gstVerification: gstVerificationSchema.optional(),
  includeArchived: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  sort: z.enum(SUPPLIER_SORTS).default("name"),
});
export type SupplierListQuery = z.infer<typeof supplierListQuerySchema>;
export const supplierListResultSchema = pageResultSchema(supplierSummarySchema);

// ---- Routes --------------------------------------------------------------------------------

function familyRoutes(family: SupplierFamily): CrmRoute[] {
  const b = SUPPLIER_FAMILY_BASE[family];
  const m = SUPPLIER_FAMILY_MODULE[family];
  return [
    { method: "GET", path: b, permission: `${m}.view` },
    { method: "POST", path: b, permission: `${m}.create` },
    { method: "GET", path: `${b}/:id`, permission: `${m}.view` },
    { method: "PATCH", path: `${b}/:id`, permission: `${m}.edit` },
    { method: "POST", path: `${b}/:id/archive`, permission: `${m}.delete` },
    { method: "POST", path: `${b}/:id/restore`, permission: `${m}.delete` },
    { method: "POST", path: `${b}/:id/gst-verification`, permission: `${m}.approve` },
  ];
}

export const SUPPLIER_ROUTES: readonly CrmRoute[] = Object.freeze(
  SUPPLIER_FAMILIES.flatMap(familyRoutes),
);
