/**
 * CRM-1: customers, phone deduplication and access requests (D-060…D-064). Orchestrator-owned.
 *
 * Routes (all under /api/v1; scope = the caller's record scope for that key, EMPLOYEE_ACCESS §4.3):
 *   GET  /customers                               [customers.view]   → pageResult(customerSummarySchema)
 *   POST /customers                               [customers.create] → customerDetailSchema (201)
 *   GET  /customers/lookup?phone=                 [customers.create] → customerLookupResponseSchema
 *   GET  /customers/:id                           [customers.view]   → customerDetailSchema
 *   PATCH /customers/:id                          [customers.edit]   → customerDetailSchema
 *   POST /customers/:id/archive | /restore        [customers.delete] → customerDetailSchema
 *   POST /customers/:id/owner                     [customers.assign] → customerDetailSchema
 *   GET  /customers/:id/transfer-candidates       [customers.assign] → ownerCandidateListSchema
 *   GET  /customers/owner-candidates              [customers.assign] → ownerCandidateListSchema
 *   POST /customer-access-requests                [customers.create] → customerAccessRequestSchema (201)
 *   GET  /customer-access-requests/mine           [customers.create] → pageResult(customerAccessRequestSchema)
 *   POST /customer-access-requests/:id/cancel     [customers.create] → customerAccessRequestSchema
 *   GET  /customer-access-requests                [customers.assign] → pageResult(customerAccessRequestReviewSchema)
 *   POST /customer-access-requests/:id/approve    [customers.assign] → customerAccessRequestReviewSchema
 *   POST /customer-access-requests/:id/reject     [customers.assign] → customerAccessRequestReviewSchema
 *
 * Out-of-scope or foreign-organisation ids answer 404 exactly like missing ones. A phone number that
 * is already used (as a primary or alternate number, archived customers included) answers 409
 * DUPLICATE_RECORD; `existingId` is present only when the caller may view that customer.
 * No PAN, payment, cost or margin data is part of this contract.
 */
import { z } from "zod";
import { problemBase } from "./common.js";
import { idSchema, instantSchema, pageQuerySchema, pageResultSchema } from "./common.js";
import { gstinSchema, stateCodeSchema } from "./pricing.js";

// ---- Phone numbers (D-060) ---------------------------------------------------

/** Stored form: E.164, "+" then 8–15 digits, country code not starting with 0. */
export const phoneE164Schema = z
  .string()
  .regex(/^\+[1-9][0-9]{7,14}$/, { error: "Use international format, e.g. +919876543210" });

const MAX_RAW_PHONE_LENGTH = 32;
export const PHONE_INVALID_MESSAGE =
  "Enter a 10-digit Indian number, or an international number starting with + or 00";

function indianNational(national: string): string | null {
  // An Indian national significant number has 10 digits and never starts with 0.
  return /^[1-9][0-9]{9}$/.test(national) ? `+91${national}` : null;
}

/**
 * Normalise a typed phone number to E.164 (the deduplication key), or null if it is not a number we
 * accept. Spaces, hyphens, dots and parentheses are ignored. Without "+" or "00" the number is read as
 * Indian: 10 digits, or 11 with the trunk prefix 0, or 12 starting with 91. Foreign numbers must start
 * with "+" or "00". Numbers with country code 91 must have exactly 10 national digits.
 * Not a full numbering-plan validation: foreign numbers are checked for length only.
 */
export function normalizePhone(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_RAW_PHONE_LENGTH) return null;
  if (!/^\+?[0-9 ().-]+$/.test(trimmed)) return null;
  const compact = trimmed.replace(/[ ().-]/g, "");

  let international: string | null = null;
  if (compact.startsWith("+")) international = compact.slice(1);
  else if (compact.startsWith("00")) international = compact.slice(2);
  if (international !== null) {
    if (!/^[1-9][0-9]{7,14}$/.test(international)) return null;
    return international.startsWith("91")
      ? indianNational(international.slice(2))
      : `+${international}`;
  }

  if (compact.length === 10) return indianNational(compact);
  if (compact.length === 11 && compact.startsWith("0")) return indianNational(compact.slice(1));
  if (compact.length === 12 && compact.startsWith("91")) return indianNational(compact.slice(2));
  return null;
}

/** A typed phone number in a request: any accepted spelling in, E.164 out. */
export const phoneInputSchema = z
  .string()
  .max(64)
  .transform((value, ctx) => {
    const e164 = normalizePhone(value);
    if (e164 === null) {
      ctx.addIssue({ code: "custom", message: PHONE_INVALID_MESSAGE });
      return z.NEVER;
    }
    return e164;
  });

// ---- Enums ---------------------------------------------------------------------

export const CUSTOMER_TYPES = ["INDIVIDUAL", "CORPORATE"] as const;
export const customerTypeSchema = z.enum(CUSTOMER_TYPES);

/** PROSPECT → ACTIVE (first booking, Phase 5) → INACTIVE. Read-only in CRM-1 (BUSINESS_WORKFLOWS §2). */
export const CUSTOMER_LIFECYCLES = ["PROSPECT", "ACTIVE", "INACTIVE"] as const;
export const customerLifecycleSchema = z.enum(CUSTOMER_LIFECYCLES);

/** Proposed default list (D-064); the owner may change it. */
export const CUSTOMER_SOURCES = [
  "WALK_IN",
  "PHONE_CALL",
  "WHATSAPP",
  "WEBSITE",
  "REFERRAL",
  "SOCIAL_MEDIA",
  "REPEAT",
  "OTHER",
] as const;
export const customerSourceSchema = z.enum(CUSTOMER_SOURCES);

/** Computed server-side from grants, scope and state (API_CONTRACTS conventions). */
export const CUSTOMER_ALLOWED_ACTIONS = ["edit", "archive", "restore", "transfer_owner"] as const;

export const MAX_ALTERNATE_PHONES = 5;
export const MAX_CUSTOMER_TAGS = 20;

// ---- Shared field rules ---------------------------------------------------------

const reason = z
  .string()
  .trim()
  .min(5, { error: "Please give a reason (min 5 characters)" })
  .max(500);
const displayName = z.string().trim().min(1).max(200);
const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const city = z.string().trim().min(1).max(100);
/** ISO 3166-1 alpha-2, upper case. */
const country = z.string().regex(/^[A-Z]{2}$/, { error: "Use a 2-letter country code, e.g. IN" });
const tag = z.string().trim().min(1).max(40);
const tags = z.array(tag).max(MAX_CUSTOMER_TAGS);
const alternatePhones = z.array(phoneInputSchema).max(MAX_ALTERNATE_PHONES);

interface PhoneAndTaxFields {
  phone?: string | undefined;
  alternatePhones?: readonly string[] | undefined;
  country?: string | undefined;
  stateCode?: string | null | undefined;
  gstin?: string | null | undefined;
}

/** Cross-field rules shared by create and update (each checks only the fields present). */
function checkPhoneAndTaxFields(r: PhoneAndTaxFields, ctx: z.RefinementCtx): void {
  const seen = new Set<string>(r.phone !== undefined ? [r.phone] : []);
  (r.alternatePhones ?? []).forEach((p, i) => {
    if (seen.has(p)) {
      ctx.addIssue({
        code: "custom",
        path: ["alternatePhones", i],
        message: "This number is already listed for the customer",
      });
    }
    seen.add(p);
  });
  if (r.country !== undefined && r.country !== "IN") {
    if (r.stateCode != null)
      ctx.addIssue({ code: "custom", path: ["stateCode"], message: "Only for Indian customers" });
    if (r.gstin != null)
      ctx.addIssue({ code: "custom", path: ["gstin"], message: "Only for Indian customers" });
  }
  if (r.gstin != null && r.stateCode != null && r.gstin.slice(0, 2) !== r.stateCode) {
    ctx.addIssue({ code: "custom", path: ["stateCode"], message: "Must match the GSTIN" });
  }
}

// ---- Requests -------------------------------------------------------------------

/**
 * POST /customers. The creator becomes the owner and the customer's department is the owner's primary
 * department. `ownerEmployeeId` (someone else as owner) needs customers.assign; the server checks it.
 * Lifecycle starts at PROSPECT and is not client-settable.
 */
export const createCustomerRequestSchema = z
  .strictObject({
    type: customerTypeSchema,
    displayName,
    phone: phoneInputSchema,
    alternatePhones: alternatePhones.default([]),
    email: email.optional(),
    city: city.optional(),
    stateCode: stateCodeSchema.optional(),
    country: country.default("IN"),
    gstin: gstinSchema.optional(),
    source: customerSourceSchema.optional(),
    tags: tags.default([]),
    ownerEmployeeId: idSchema.optional(),
  })
  .superRefine(checkPhoneAndTaxFields);
export type CreateCustomerRequest = z.infer<typeof createCustomerRequestSchema>;

/**
 * PATCH /customers/:id. Optimistic concurrency via `expectedVersion` (409 VERSION_CONFLICT).
 * `alternatePhones` replaces the whole list. Null clears an optional field. Owner, department and
 * lifecycle are not editable here. The server re-checks cross-field rules against stored values.
 */
export const updateCustomerRequestSchema = z
  .strictObject({
    expectedVersion: z.number().int().min(1),
    type: customerTypeSchema.optional(),
    displayName: displayName.optional(),
    phone: phoneInputSchema.optional(),
    alternatePhones: alternatePhones.optional(),
    email: email.nullable().optional(),
    city: city.nullable().optional(),
    stateCode: stateCodeSchema.nullable().optional(),
    country: country.optional(),
    gstin: gstinSchema.nullable().optional(),
    source: customerSourceSchema.nullable().optional(),
    tags: tags.optional(),
  })
  .refine((r) => Object.keys(r).some((k) => k !== "expectedVersion"), {
    error: "Nothing to update",
  })
  .superRefine(checkPhoneAndTaxFields);
export type UpdateCustomerRequest = z.infer<typeof updateCustomerRequestSchema>;

/** POST /customers/:id/archive and /restore. Archived customers still reserve their phone numbers. */
export const archiveCustomerRequestSchema = z.strictObject({ reason });
export const restoreCustomerRequestSchema = z.strictObject({ reason });

/**
 * POST /customers/:id/owner [customers.assign]. Rules (D-049/D-050): the new owner must hold
 * customers.view; a non-owner never transfers to themselves; below customers.assign scope all the new
 * owner's primary department must be one of the caller's. The customer's department becomes the new
 * owner's primary department.
 */
export const transferCustomerOwnerRequestSchema = z.strictObject({
  employeeId: idSchema,
  reason,
  expectedVersion: z.number().int().min(1),
});

// ---- Views ----------------------------------------------------------------------

export const employeeRefSchema = z.strictObject({
  employeeId: idSchema,
  name: z.string().min(1),
});

/** List row (GET /customers). */
export const customerSummarySchema = z.strictObject({
  id: idSchema,
  type: customerTypeSchema,
  displayName: z.string().min(1),
  phoneE164: phoneE164Schema,
  email: z.string().nullable(),
  city: z.string().nullable(),
  lifecycle: customerLifecycleSchema,
  owner: employeeRefSchema,
  departmentId: idSchema.nullable(),
  tags: z.array(z.string()),
  archived: z.boolean(),
  updatedAt: instantSchema,
});
export type CustomerSummary = z.infer<typeof customerSummarySchema>;

/** Single customer (GET/POST/PATCH and actions). */
export const customerDetailSchema = customerSummarySchema.extend({
  alternatePhones: z.array(phoneE164Schema),
  stateCode: z.string().nullable(),
  country: z.string(),
  gstin: z.string().nullable(),
  source: customerSourceSchema.nullable(),
  createdAt: instantSchema,
  createdBy: employeeRefSchema.nullable(),
  version: z.number().int().min(1),
  allowedActions: z.array(z.enum(CUSTOMER_ALLOWED_ACTIONS)),
});
export type CustomerDetail = z.infer<typeof customerDetailSchema>;

// ---- Owner candidates (G2, D-067) -----------------------------------------------------

/**
 * GET /customers/:id/transfer-candidates (new owner for that customer) and
 * GET /customers/owner-candidates (owner on create), both [customers.assign]. Only employees the
 * caller may hand a customer to (D-050, D-064): ACTIVE, holding customers.view or the organisation
 * owner, inside the caller's departments below customers.assign scope all; never the caller unless
 * they are the organisation owner, never the current owner. Needs no employees.view and returns no
 * directory data. POST /customers/:id/owner and POST /customers re-check every rule on the server.
 */
export const ownerCandidateQuerySchema = pageQuerySchema.extend({
  q: z.string().trim().min(1).max(100).optional(),
});
export type OwnerCandidateQuery = z.infer<typeof ownerCandidateQuerySchema>;

export const OWNER_CANDIDATE_KEYS = ["employeeId", "name", "departmentName"] as const;
export const ownerCandidateSchema = z.strictObject({
  employeeId: idSchema,
  name: z.string().min(1),
  /** Primary department, to tell same-named colleagues apart. */
  departmentName: z.string().nullable(),
});
export type OwnerCandidate = z.infer<typeof ownerCandidateSchema>;
export const ownerCandidateListSchema = pageResultSchema(ownerCandidateSchema);

// ---- List query -------------------------------------------------------------------

export const CUSTOMER_SORTS = [
  "displayName",
  "-displayName",
  "createdAt",
  "-createdAt",
  "updatedAt",
  "-updatedAt",
] as const;

/**
 * GET /customers. Flat parameters (D-047). `q` matches name, email or phone digits. Filters only
 * narrow the caller's scope (AC-03); `total` counts only visible customers.
 */
export const customerListQuerySchema = pageQuerySchema.extend({
  q: z.string().trim().min(1).max(100).optional(),
  type: customerTypeSchema.optional(),
  lifecycle: customerLifecycleSchema.optional(),
  ownerEmployeeId: idSchema.optional(),
  departmentId: idSchema.optional(),
  tag: tag.optional(),
  includeArchived: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  sort: z.enum(CUSTOMER_SORTS).default("-updatedAt"),
});
export type CustomerListQuery = z.infer<typeof customerListQuerySchema>;

// ---- Lookup (D-062) -------------------------------------------------------------------

/** GET /customers/lookup?phone= — call before creating a customer. */
export const customerLookupQuerySchema = z.strictObject({ phone: phoneInputSchema });

const lookupNotFoundSchema = z.strictObject({ result: z.literal("NOT_FOUND") });

/** The caller may view the matching customer (customers.view scope). Archived customers included. */
const lookupVisibleSchema = z.strictObject({
  result: z.literal("VISIBLE"),
  customer: z.strictObject({
    id: idSchema,
    displayName: z.string().min(1),
    phoneE164: phoneE164Schema,
    lifecycle: customerLifecycleSchema,
    archived: z.boolean(),
    owner: employeeRefSchema,
    matchedOn: z.enum(["PRIMARY", "ALTERNATE"]),
  }),
});

/**
 * The number belongs to a customer outside the caller's scope: existence only. No id, name, phone,
 * owner or match detail, so the caller can request access instead of creating a duplicate.
 * `pendingRequestId` is the caller's own pending request for this number, if any.
 */
const lookupRestrictedSchema = z.strictObject({
  result: z.literal("RESTRICTED"),
  canRequestAccess: z.boolean(),
  pendingRequestId: idSchema.nullable(),
});
export const CUSTOMER_LOOKUP_RESTRICTED_KEYS = Object.keys(lookupRestrictedSchema.shape);

export const customerLookupResponseSchema = z.discriminatedUnion("result", [
  lookupNotFoundSchema,
  lookupVisibleSchema,
  lookupRestrictedSchema,
]);
export type CustomerLookupResponse = z.infer<typeof customerLookupResponseSchema>;

// ---- Duplicate-record problem (409) -----------------------------------------------------

/** POST/PATCH /customers when a phone number is taken. `existingId` only if the caller can view it. */
export const duplicateCustomerErrorSchema = z.strictObject({
  ...problemBase,
  status: z.literal(409),
  code: z.literal("DUPLICATE_RECORD"),
  fieldErrors: z
    .array(
      z.strictObject({
        path: z.string().regex(/^(phone|alternatePhones\.[0-9]+)$/),
        code: z.literal("phone_in_use"),
        message: z.string().min(1).max(500),
      }),
    )
    .min(1),
  existingId: idSchema.optional(),
});

// ---- Access requests (D-063) --------------------------------------------------------------

export const CUSTOMER_ACCESS_REQUEST_STATUSES = [
  "PENDING",
  "APPROVED",
  "REJECTED",
  "CANCELLED",
] as const;
export const customerAccessRequestStatusSchema = z.enum(CUSTOMER_ACCESS_REQUEST_STATUSES);

/**
 * POST /customer-access-requests. Identified by the phone number the requester already knows, so no
 * customer id is ever disclosed to them. Repeating a request while one is PENDING returns that one.
 */
export const createCustomerAccessRequestSchema = z.strictObject({
  phone: phoneInputSchema,
  reason,
});

/** POST /customer-access-requests/:id/approve. Grants a SECONDARY customer assignment. */
export const approveCustomerAccessRequestSchema = z.strictObject({
  note: z.string().trim().max(500).optional(),
});
/** POST /customer-access-requests/:id/reject. */
export const rejectCustomerAccessRequestSchema = z.strictObject({ note: reason });

/** Requester's view: no customer details; `customerId` appears only once APPROVED. */
export const customerAccessRequestSchema = z
  .strictObject({
    id: idSchema,
    status: customerAccessRequestStatusSchema,
    phoneE164: phoneE164Schema,
    reason: z.string(),
    createdAt: instantSchema,
    decidedAt: instantSchema.nullable(),
    decisionNote: z.string().nullable(),
    customerId: idSchema.nullable(),
  })
  .refine((r) => (r.customerId !== null) === (r.status === "APPROVED"), {
    error: "customerId is present exactly when the request is approved",
    path: ["customerId"],
  });
export type CustomerAccessRequest = z.infer<typeof customerAccessRequestSchema>;

/** Reviewer's view (owner or customers.assign over the customer). */
export const customerAccessRequestReviewSchema = z.strictObject({
  id: idSchema,
  status: customerAccessRequestStatusSchema,
  reason: z.string(),
  createdAt: instantSchema,
  requester: employeeRefSchema,
  customer: z.strictObject({
    id: idSchema,
    displayName: z.string().min(1),
    phoneE164: phoneE164Schema,
    owner: employeeRefSchema,
  }),
  decidedAt: instantSchema.nullable(),
  decidedBy: employeeRefSchema.nullable(),
  decisionNote: z.string().nullable(),
});
export type CustomerAccessRequestReview = z.infer<typeof customerAccessRequestReviewSchema>;

/** GET /customer-access-requests (reviewer queue; default PENDING) and /mine. */
export const customerAccessRequestListQuerySchema = pageQuerySchema.extend({
  status: customerAccessRequestStatusSchema.optional(),
});
