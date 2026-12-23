/**
 * BE-005 contracts: employee administration, departments, permission administration (templates,
 * copy, preview), resource assignments, audit log, access review. See docs/API_CONTRACTS.md.
 */
import { z } from "zod";
import {
  calendarDateSchema,
  cursorQuerySchema,
  idSchema,
  instantSchema,
  pageQuerySchema,
  pageResultSchema,
} from "./common.js";
import {
  departmentMembershipSchema,
  maxDiscountBpsSchema,
  permissionChangeSchema,
  permissionGrantListSchema,
  resourceAssignmentSchema,
  resourceTypeSchema,
  sensitivePermissionListSchema,
} from "./access.js";
import { userStatusSchema } from "./me.js";
import { moduleSchema, scopeSchema } from "./permissions.js";

const reason = z
  .string()
  .trim()
  .min(5, { error: "Please give a reason (min 5 characters)" })
  .max(500);
const phone = z
  .string()
  .regex(/^\+[1-9][0-9]{7,14}$/, { error: "Use international format, e.g. +919876543210" });

// ---- Employees ---------------------------------------------------------------

export const employeeSummarySchema = z.strictObject({
  id: idSchema,
  userId: idSchema,
  name: z.string(),
  email: z.string(),
  designation: z.string().nullable(),
  employeeCode: z.string().nullable(),
  status: userStatusSchema,
  isOwner: z.boolean(),
  primaryDepartment: z.strictObject({ id: idSchema, name: z.string() }).nullable(),
  lastLoginAt: instantSchema.nullable(),
  createdAt: instantSchema,
});
export type EmployeeSummary = z.infer<typeof employeeSummarySchema>;

export const employeeDetailSchema = employeeSummarySchema.extend({
  phoneE164: z.string().nullable(),
  managerId: idSchema.nullable(),
  joinDate: calendarDateSchema.nullable(),
  templateAppliedId: idSchema.nullable(),
  departments: z.array(departmentMembershipSchema),
});
export type EmployeeDetail = z.infer<typeof employeeDetailSchema>;

/** Flat query params (Express' simple query parser): ?status=ACTIVE&departmentId=…&q=riya&page=1 */
export const employeeListQuerySchema = pageQuerySchema.extend({
  status: userStatusSchema.optional(),
  departmentId: idSchema.optional(),
  q: z.string().trim().min(1).max(100).optional(),
});

export const updateEmployeeProfileRequestSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(150).optional(),
    designation: z.string().trim().max(100).nullable().optional(),
    employeeCode: z.string().trim().min(1).max(32).nullable().optional(),
    phoneE164: phone.nullable().optional(),
    managerId: idSchema.nullable().optional(),
    joinDate: calendarDateSchema.nullable().optional(),
    reason,
  })
  .refine((r) => Object.keys(r).some((k) => k !== "reason"), { error: "Nothing to update" });

export const INVITATION_STATES = ["PENDING", "EXPIRED", "USED", "REVOKED"] as const;
export const activationStatusSchema = z.strictObject({
  employeeId: idSchema,
  status: userStatusSchema,
  hasPassword: z.boolean(),
  totpEnabled: z.boolean(),
  lastLoginAt: instantSchema.nullable(),
  latestInvitation: z
    .strictObject({
      issuedAt: instantSchema,
      expiresAt: instantSchema,
      state: z.enum(INVITATION_STATES),
    })
    .nullable(),
});

export const reactivateEmployeeRequestSchema = z.strictObject({ reason });
/** ACTIVE when the employee already has a password; otherwise INVITED with a fresh one-time link. */
export const reactivateEmployeeResponseSchema = z.strictObject({
  status: z.enum(["ACTIVE", "INVITED"]),
  activationUrl: z.url().optional(),
  activationExpiresAt: instantSchema.optional(),
});

// ---- Departments -------------------------------------------------------------

export const createDepartmentRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  code: z
    .string()
    .trim()
    .regex(/^[A-Z][A-Z0-9_]{1,31}$/, { error: "Use 2–32 uppercase letters, digits or _" }),
});
export const updateDepartmentRequestSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(100).optional(),
    code: createDepartmentRequestSchema.shape.code.optional(),
    reason,
  })
  .refine((r) => r.name !== undefined || r.code !== undefined, { error: "Nothing to update" });
/** GET /departments?includeArchived=true|false (default false). */
export const departmentListQuerySchema = z.strictObject({
  includeArchived: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});
export const archiveDepartmentRequestSchema = z.strictObject({ reason });

export const departmentMemberSchema = z.strictObject({
  employeeId: idSchema,
  name: z.string(),
  email: z.string(),
  status: userStatusSchema,
  isPrimary: z.boolean(),
});

export type DepartmentMember = z.infer<typeof departmentMemberSchema>;
/** GET /departments/:id/members?page=&pageSize= — bounded (pageSize ≤ 100), ordered by name then id. */
export const departmentMembersQuerySchema = pageQuerySchema;
/** `total` counts only members inside the caller's employees.view scope. */
export const departmentMembersPageSchema = pageResultSchema(departmentMemberSchema);
export type DepartmentMembersPage = z.infer<typeof departmentMembersPageSchema>;

export const membershipHistoryEntrySchema = z.strictObject({
  at: instantSchema,
  action: z.enum(["ADDED", "REMOVED", "PRIMARY_CHANGED"]),
  departmentId: idSchema,
  departmentName: z.string().nullable(),
  actorUserId: idSchema.nullable(),
  reason: z.string().nullable(),
});

// ---- Permission administration ----------------------------------------------

/**
 * Template application mode.
 * merge (default): template grants are added/overwritten for the template's own keys; manual grants
 *   for other keys and manually added sensitive keys are KEPT. Discount limit becomes the template's.
 * replace: the employee's access becomes exactly the template (explicit, destructive).
 */
export const TEMPLATE_APPLY_MODES = ["merge", "replace"] as const;
export const templateApplyModeSchema = z.enum(TEMPLATE_APPLY_MODES);

export const applyTemplateWithModeRequestSchema = z.strictObject({
  templateId: idSchema,
  mode: templateApplyModeSchema.default("merge"),
  expectedPermissionsVersion: z.number().int().min(0),
  reason,
});

export const reapplyTemplateRequestSchema = z.strictObject({
  mode: templateApplyModeSchema.default("merge"),
  /** Defaults to every employee whose access was last set from this template. */
  employeeIds: z.array(idSchema).min(1).max(500).optional(),
  reason,
});
export const reapplyTemplateResponseSchema = z.strictObject({
  results: z.array(
    z.strictObject({
      employeeId: idSchema,
      outcome: z.enum(["UPDATED", "UNCHANGED", "SKIPPED"]),
      reason: z.string().optional(),
    }),
  ),
});

export const accessPreviewRequestSchema = z.discriminatedUnion("source", [
  z.strictObject({
    source: z.literal("explicit"),
    grants: permissionGrantListSchema,
    sensitive: sensitivePermissionListSchema,
    maxDiscountBps: maxDiscountBpsSchema,
  }),
  z.strictObject({
    source: z.literal("template"),
    templateId: idSchema,
    mode: templateApplyModeSchema.default("merge"),
  }),
  z.strictObject({ source: z.literal("employee"), sourceEmployeeId: idSchema }),
]);

const accessSnapshot = z.strictObject({
  grants: permissionGrantListSchema,
  sensitive: sensitivePermissionListSchema,
  maxDiscountBps: maxDiscountBpsSchema,
});

export const delegationViolationSchema = z.strictObject({
  code: z.enum([
    "ACTOR_LACKS_EMPLOYEES_EDIT",
    "TARGET_IS_OWNER",
    "SELF_EDIT",
    "GRANT_EXCEEDS_ACTOR",
    "SENSITIVE_NOT_HELD",
    "DISCOUNT_EXCEEDS_ACTOR",
  ]),
  key: z.string().optional(),
  scope: scopeSchema.optional(),
  maxDiscountBps: z.number().int().optional(),
});

export const accessPreviewResponseSchema = z.strictObject({
  current: accessSnapshot,
  proposed: accessSnapshot,
  change: permissionChangeSchema,
  /** Empty when the caller may apply the change. */
  violations: z.array(delegationViolationSchema),
  secondFactorRequiredAfter: z.boolean(),
  /** True when applying would revoke the employee's sessions (2FA becomes mandatory). */
  sessionsWillBeRevoked: z.boolean(),
  currentPermissionsVersion: z.number().int().min(0),
});

export const permissionTemplateDetailSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  description: z.string(),
  isSystem: z.boolean(),
  grants: permissionGrantListSchema,
  sensitive: sensitivePermissionListSchema,
  maxDiscountBps: maxDiscountBpsSchema,
  appliedToEmployees: z.number().int().min(0),
  updatedAt: instantSchema,
});
export const upsertPermissionTemplateRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).default(""),
  grants: permissionGrantListSchema,
  sensitive: sensitivePermissionListSchema,
  maxDiscountBps: maxDiscountBpsSchema,
  reason,
});

// ---- Assignments ---------------------------------------------------------------

export const assignmentListQuerySchema = z.strictObject({
  resourceType: resourceTypeSchema.optional(),
  includeEnded: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});
export const endAssignmentRequestSchema = z.strictObject({ reason });
export const transferAssignmentRequestSchema = z.strictObject({ toEmployeeId: idSchema, reason });
export const bulkTransferResponseSchema = z.strictObject({ transferred: z.number().int().min(0) });
export const assignmentWithNamesSchema = resourceAssignmentSchema.extend({
  employeeName: z.string(),
  reason: z.string().nullable(),
});

// ---- Audit log ---------------------------------------------------------------

export const AUDIT_CATEGORIES = [
  "authentication",
  "lifecycle",
  "permissions",
  "assignments",
  "departments",
  "templates",
  "access_review",
  "tax",
  "finance",
  "customers",
  "suppliers",
  "system",
] as const;
export const auditCategorySchema = z.enum(AUDIT_CATEGORIES);

/** Registry of audit actions → category and permission module. Unknown actions map to "system". */
export const AUDIT_ACTIONS = {
  LOGIN_SUCCEEDED: { category: "authentication", module: null },
  LOGIN_PASSWORD_VERIFIED: { category: "authentication", module: null },
  LOGIN_FAILED: { category: "authentication", module: null },
  LOGOUT: { category: "authentication", module: null },
  TOTP_ENROLLED: { category: "authentication", module: null },
  PASSWORD_CHANGED: { category: "authentication", module: null },
  EMPLOYEE_INVITED: { category: "lifecycle", module: "employees" },
  EMPLOYEE_ACTIVATED: { category: "lifecycle", module: "employees" },
  EMPLOYEE_DEACTIVATED: { category: "lifecycle", module: "employees" },
  EMPLOYEE_REACTIVATED: { category: "lifecycle", module: "employees" },
  EMPLOYEE_INVITATION_REISSUED: { category: "lifecycle", module: "employees" },
  EMPLOYEE_PROFILE_UPDATED: { category: "lifecycle", module: "employees" },
  PERMISSIONS_CHANGED: { category: "permissions", module: "employees" },
  ASSIGNMENT_CREATED: { category: "assignments", module: null },
  ASSIGNMENT_ENDED: { category: "assignments", module: null },
  ASSIGNMENT_TRANSFERRED: { category: "assignments", module: null },
  DEPARTMENT_CREATED: { category: "departments", module: "employees" },
  DEPARTMENT_UPDATED: { category: "departments", module: "employees" },
  DEPARTMENT_ARCHIVED: { category: "departments", module: "employees" },
  DEPARTMENT_MEMBERSHIP_CHANGED: { category: "departments", module: "employees" },
  TEMPLATE_CREATED: { category: "templates", module: "employees" },
  TEMPLATE_UPDATED: { category: "templates", module: "employees" },
  ACCESS_REVIEWED: { category: "access_review", module: "employees" },
  TAX_RULE_CREATED: { category: "tax", module: "gst" },
  TAX_RULE_UPDATED: { category: "tax", module: "gst" },
  TAX_RULE_SUBMITTED: { category: "tax", module: "gst" },
  TAX_RULE_APPROVED: { category: "tax", module: "gst" },
  TAX_RULE_RETIRED: { category: "tax", module: "gst" },
  GST_REGISTRATION_CREATED: { category: "tax", module: "gst" },
  GST_REGISTRATION_ENDED: { category: "tax", module: "gst" },
  GST_REGISTRATION_ADDRESS_SET: { category: "tax", module: "gst" },
  EXCHANGE_RATE_CREATED: { category: "finance", module: "finance" },
  FINANCIAL_SETTINGS_UPDATED: { category: "finance", module: "settings" },
  CUSTOMER_CREATED: { category: "customers", module: "customers" },
  CUSTOMER_UPDATED: { category: "customers", module: "customers" },
  CUSTOMER_ARCHIVED: { category: "customers", module: "customers" },
  CUSTOMER_RESTORED: { category: "customers", module: "customers" },
  CUSTOMER_OWNER_CHANGED: { category: "customers", module: "customers" },
  /** A lookup matched a customer outside the caller's scope (probing detection, D-062). */
  CUSTOMER_LOOKUP_RESTRICTED: { category: "customers", module: "customers" },
  CUSTOMER_ACCESS_REQUESTED: { category: "customers", module: "customers" },
  CUSTOMER_ACCESS_APPROVED: { category: "customers", module: "customers" },
  CUSTOMER_ACCESS_REJECTED: { category: "customers", module: "customers" },
  CUSTOMER_ACCESS_CANCELLED: { category: "customers", module: "customers" },
  // CRM-3 (D-070): travellers and preferences sit under customers.edit, interactions and notes under crm.
  CUSTOMER_PREFERENCES_UPDATED: { category: "customers", module: "customers" },
  TRAVELLER_CREATED: { category: "customers", module: "customers" },
  TRAVELLER_UPDATED: { category: "customers", module: "customers" },
  TRAVELLER_ARCHIVED: { category: "customers", module: "customers" },
  TRAVELLER_RESTORED: { category: "customers", module: "customers" },
  INTERACTION_LOGGED: { category: "customers", module: "crm" },
  NOTE_CREATED: { category: "customers", module: "crm" },
  NOTE_UPDATED: { category: "customers", module: "crm" },
  // CRM-4 (D-072). Archive and restore are audited only; they have no timeline event in the MVP.
  ENQUIRY_CREATED: { category: "customers", module: "enquiries" },
  ENQUIRY_UPDATED: { category: "customers", module: "enquiries" },
  ENQUIRY_STATUS_CHANGED: { category: "customers", module: "enquiries" },
  ENQUIRY_OWNER_CHANGED: { category: "customers", module: "enquiries" },
  ENQUIRY_ARCHIVED: { category: "customers", module: "enquiries" },
  ENQUIRY_RESTORED: { category: "customers", module: "enquiries" },
  // SUP-1 (D-073). Module "suppliers" for every family: the audit module is a filter only.
  SUPPLIER_CREATED: { category: "suppliers", module: "suppliers" },
  SUPPLIER_UPDATED: { category: "suppliers", module: "suppliers" },
  SUPPLIER_ARCHIVED: { category: "suppliers", module: "suppliers" },
  SUPPLIER_RESTORED: { category: "suppliers", module: "suppliers" },
  SUPPLIER_GST_VERIFIED: { category: "suppliers", module: "suppliers" },
  SUPPLIER_GST_UNVERIFIED: { category: "suppliers", module: "suppliers" },
  // ENG-1 (D-074): hotel properties and vehicles, audited under the suppliers (catalogue) category.
  HOTEL_CREATED: { category: "suppliers", module: "hotels" },
  HOTEL_UPDATED: { category: "suppliers", module: "hotels" },
  HOTEL_ARCHIVED: { category: "suppliers", module: "hotels" },
  HOTEL_RESTORED: { category: "suppliers", module: "hotels" },
  // SUP-2 (D-085): rooms, contracts, rates, availability; ids, dates, codes and meal plan only
  HOTEL_ROOM_CREATED: { category: "suppliers", module: "hotels" },
  HOTEL_ROOM_UPDATED: { category: "suppliers", module: "hotels" },
  HOTEL_ROOM_ARCHIVED: { category: "suppliers", module: "hotels" },
  HOTEL_ROOM_RESTORED: { category: "suppliers", module: "hotels" },
  HOTEL_CONTRACT_CREATED: { category: "suppliers", module: "hotels" },
  HOTEL_CONTRACT_UPDATED: { category: "suppliers", module: "hotels" },
  HOTEL_CONTRACT_CANCELLED: { category: "suppliers", module: "hotels" },
  HOTEL_RATE_CREATED: { category: "suppliers", module: "hotels" },
  HOTEL_RATE_REVISED: { category: "suppliers", module: "hotels" },
  HOTEL_RATE_RETIRED: { category: "suppliers", module: "hotels" },
  HOTEL_AVAILABILITY_SET: { category: "suppliers", module: "hotels" },
  HOTEL_AVAILABILITY_REMOVED: { category: "suppliers", module: "hotels" },
  VEHICLE_CREATED: { category: "suppliers", module: "transport" },
  VEHICLE_UPDATED: { category: "suppliers", module: "transport" },
  VEHICLE_ARCHIVED: { category: "suppliers", module: "transport" },
  VEHICLE_RESTORED: { category: "suppliers", module: "transport" },
  // SUP-3 (D-086): transport rates and vehicle availability; ids, dates, basis and charge types only
  TRANSPORT_RATE_CREATED: { category: "suppliers", module: "transport" },
  TRANSPORT_RATE_REVISED: { category: "suppliers", module: "transport" },
  TRANSPORT_RATE_RETIRED: { category: "suppliers", module: "transport" },
  VEHICLE_AVAILABILITY_SET: { category: "suppliers", module: "transport" },
  VEHICLE_AVAILABILITY_REMOVED: { category: "suppliers", module: "transport" },
  // SUP-4 (D-087): the managed destination list (organisation reference data)
  DESTINATION_CREATED: { category: "suppliers", module: "settings" },
  DESTINATION_UPDATED: { category: "suppliers", module: "settings" },
  DESTINATION_ARCHIVED: { category: "suppliers", module: "settings" },
  DESTINATION_RESTORED: { category: "suppliers", module: "settings" },
  // ENG-3 (D-089): itinerary templates
  ITINERARY_TEMPLATE_CREATED: { category: "customers", module: "itineraries" },
  ITINERARY_TEMPLATE_UPDATED: { category: "customers", module: "itineraries" },
  ITINERARY_TEMPLATE_ARCHIVED: { category: "customers", module: "itineraries" },
  ITINERARY_TEMPLATE_RESTORED: { category: "customers", module: "itineraries" },
  ITINERARY_CREATED: { category: "customers", module: "itineraries" },
  ITINERARY_UPDATED: { category: "customers", module: "itineraries" },
  ITINERARY_DAYS_UPDATED: { category: "customers", module: "itineraries" },
  ITINERARY_ARCHIVED: { category: "customers", module: "itineraries" },
  ITINERARY_RESTORED: { category: "customers", module: "itineraries" },
  QUOTATION_CREATED: { category: "customers", module: "quotations" },
  QUOTATION_PRICED: { category: "customers", module: "quotations" },
  QUOTATION_CONTENT_UPDATED: { category: "customers", module: "quotations" },
  QUOTATION_FINALIZED: { category: "customers", module: "quotations" },
  QUOTATION_APPROVED: { category: "customers", module: "quotations" },
  QUOTATION_REJECTED: { category: "customers", module: "quotations" },
  QUOTATION_REVISED: { category: "customers", module: "quotations" },
  QUOTATION_PDF_GENERATED: { category: "customers", module: "quotations" },
  QUOTATION_PDF_DOWNLOADED: { category: "customers", module: "quotations" },
  QUOTATION_SHARE_LINK_CREATED: { category: "customers", module: "quotations" },
  QUOTATION_SHARE_MARKED_SHARED: { category: "customers", module: "quotations" },
  // BOOK-001 (D-078)
  BOOKING_CREATED: { category: "customers", module: "bookings" },
  BOOKING_UPDATED: { category: "customers", module: "bookings" },
  BOOKING_STATUS_CHANGED: { category: "customers", module: "bookings" },
  // BOOK-002 (D-090): supplier confirmations
  BOOKING_SERVICE_ADDED: { category: "customers", module: "operations" },
  BOOKING_SERVICE_UPDATED: { category: "customers", module: "operations" },
  BOOKING_SERVICE_STATUS_CHANGED: { category: "customers", module: "operations" },
  // FIN-001 (D-079); entity = the payment; ids and codes only
  PAYMENT_RECORDED: { category: "finance", module: "finance" },
  // FIN-008 (D-091): supplier bills and payments
  SUPPLIER_BILL_CREATED: { category: "finance", module: "finance" },
  SUPPLIER_BILL_CANCELLED: { category: "finance", module: "finance" },
  SUPPLIER_PAYMENT_RECORDED: { category: "finance", module: "finance" },
  SUPPLIER_PAYMENT_REVERSED: { category: "finance", module: "finance" },
  // FIN-004 (D-092): draft invoices and credit notes
  INVOICE_ISSUED: { category: "finance", module: "finance" },
  CREDIT_NOTE_ISSUED: { category: "finance", module: "finance" },
  // FIN-005 (D-093): accountant exports
  FINANCE_EXPORTED: { category: "finance", module: "finance" },
  // FIN-006 (D-094): cancellation settlement
  BOOKING_CANCELLATION_SETTLED: { category: "finance", module: "finance" },
  PAYMENT_CONFIRMED: { category: "finance", module: "finance" },
  PAYMENT_FAILED: { category: "finance", module: "finance" },
  PAYMENT_REFUNDED: { category: "finance", module: "finance" },
  PAYMENT_REVERSED: { category: "finance", module: "finance" },
  // Sensitive reads (EMPLOYEE_ACCESS §8): the ledger of a booking (entity = booking) and a receipt (payment)
  PAYMENTS_VIEWED: { category: "finance", module: "finance" },
  PAYMENT_RECEIPT_DOWNLOADED: { category: "finance", module: "finance" },
  // FIN-002 (D-080): schedule revision set (entity = booking); sensitive reads of a schedule and the due list
  PAYMENT_SCHEDULE_SET: { category: "finance", module: "finance" },
  PAYMENT_SCHEDULE_VIEWED: { category: "finance", module: "finance" },
  INSTALMENTS_DUE_VIEWED: { category: "finance", module: "finance" },
  // CRM-5 (D-081); entity = the task; ids and codes only
  TASK_CREATED: { category: "customers", module: "followups" },
  TASK_UPDATED: { category: "customers", module: "followups" },
  TASK_COMPLETED: { category: "customers", module: "followups" },
  TASK_CANCELLED: { category: "customers", module: "followups" },
  TASK_REASSIGNED: { category: "customers", module: "followups" },
  // FIN-003 (D-082)
  PAYMENT_REMINDER_SETTINGS_UPDATED: { category: "finance", module: "settings" },
  // CRM-6 (D-083): exports (row count and filters, never row data); handover summary on the employee
  // (each moved record is also audited as *_OWNER_CHANGED / TASK_REASSIGNED)
  CUSTOMERS_EXPORTED: { category: "customers", module: "customers" },
  ENQUIRIES_EXPORTED: { category: "customers", module: "enquiries" },
  CRM_HANDOVER_COMPLETED: { category: "assignments", module: null },
  SEED_RUN: { category: "system", module: null },
} as const satisfies Record<
  string,
  { category: (typeof AUDIT_CATEGORIES)[number]; module: z.infer<typeof moduleSchema> | null }
>;
export type AuditAction = keyof typeof AUDIT_ACTIONS;

export const auditQuerySchema = cursorQuerySchema.extend({
  /** Who performed the action. */
  actorEmployeeId: idSchema.optional(),
  /** Employee the action was about (entityType Employee). */
  employeeId: idSchema.optional(),
  action: z
    .string()
    .regex(/^[A-Z_]{3,64}$/)
    .optional(),
  category: auditCategorySchema.optional(),
  /** Module of the affected resource (assignments are mapped by resource type). */
  module: moduleSchema.optional(),
  from: instantSchema.optional(),
  to: instantSchema.optional(),
});

export const auditEventSchema = z.strictObject({
  id: idSchema,
  at: instantSchema,
  action: z.string(),
  category: auditCategorySchema,
  module: moduleSchema.nullable(),
  actorUserId: idSchema.nullable(),
  actorName: z.string().nullable(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  before: z.unknown(),
  after: z.unknown(),
  reason: z.string().nullable(),
  requestId: z.string().nullable(),
});
export type AuditEvent = z.infer<typeof auditEventSchema>;

// ---- Access review -------------------------------------------------------------

export const accessReviewSchema = z.strictObject({
  employee: employeeDetailSchema,
  effective: z.strictObject({
    isOwner: z.boolean(),
    grants: permissionGrantListSchema,
    sensitive: sensitivePermissionListSchema,
    maxDiscountBps: maxDiscountBpsSchema,
    permissionsVersion: z.number().int().min(0),
    secondFactorRequired: z.boolean(),
    totpEnabled: z.boolean(),
    activeSessions: z.number().int().min(0),
  }),
  assignments: z.array(assignmentWithNamesSchema),
  lastReview: z
    .strictObject({
      at: instantSchema,
      reviewerUserId: idSchema.nullable(),
      notes: z.string().nullable(),
    })
    .nullable(),
  permissionHistory: z.array(auditEventSchema),
});
export const markAccessReviewedRequestSchema = z.strictObject({
  notes: z.string().trim().max(1000).optional(),
});
