/**
 * CRM-6: assignment history, the leaver handover, CSV exports (D-083). Orchestrator-owned.
 * The dashboard CRM section is in dashboard.ts; the enquiry `stage` / `createdFrom` filters in enquiries.ts.
 *
 *   GET  /customers/:id/assignment-history  [customers.view]   → assignmentHistorySchema
 *   GET  /enquiries/:id/assignment-history  [enquiries.view]   → assignmentHistorySchema
 *   GET  /customers/export                  [customers.export] → text/csv (CUSTOMER_EXPORT_COLUMNS)
 *   GET  /enquiries/export                  [enquiries.export] → text/csv (ENQUIRY_EXPORT_COLUMNS)
 *   GET  /employees/:id/crm-handover        [employees.view]   → crmHandoverPreviewSchema
 *   POST /employees/:id/crm-handover        [employees.edit]   → crmHandoverResultSchema
 *
 * Assignment history. One record's ownership and shared-access periods, newest first (by `from`, then
 * owner before assignment). Owner periods come from the creation and every *_OWNER_CHANGED audit row
 * (single transfers and handovers); assignment periods from ResourceAssignment rows (any role, ended
 * ones included). Out-of-scope ids are the standard 404. Names of inactive employees are still shown.
 *
 * Handover (the "reassignment wizard" opened on deactivation, EMPLOYEE_ACCESS §9). The source employee
 * (path id, any status, inside the caller's employees.view scope or 404) hands everything of a type to
 * one person per type (owner-approved):
 *   customers  every customer it owns (archived included) → new owner; department = target's primary
 *   enquiries  every enquiry it owns (archived and closed included) → new owner, same department rule
 *   tasks      every OPEN task assigned to it, of any type → new assignee; private tasks move and stay
 *              private (owner-approved), so the new assignee joins their audience
 * Each requested type needs HANDOVER_TYPE_PERMISSIONS[type] at scope all (403 otherwise). The target
 * must be ACTIVE, not the source, and hold the type's view permission (customers.view, enquiries.view,
 * followups.view) or be the organisation owner: 422 `handover_target_invalid` (path the type). Types run
 * in the order customers → enquiries → tasks in one transaction; a task whose linked customer or enquiry
 * the target still cannot see fails the whole request with 422 `assignee_cannot_see_record` (D-081 (3),
 * as a single reassignment; a payment reminder's booking is not required, D-082 (3)). A non-owner never
 * hands records to themselves (D-050: 403). Every moved record bumps its version and is audited and put on the timeline exactly like
 * a single transfer (CUSTOMER_OWNER_CHANGED, ENQUIRY_OWNER_CHANGED, TASK_REASSIGNED, with the reason),
 * plus one CRM_HANDOVER_COMPLETED on the employee with the counts. Moving nothing is allowed (moved 0).
 * Shared-access (SECONDARY/OPS) assignments are not moved here: POST /assignments/bulk-transfer does that.
 * The preview's sections, and the result's, are present only for the types the caller may move / moved.
 *
 * Exports. The list filters of GET /customers / GET /enquiries (no paging, no sort). Rows are bounded by
 * both the caller's view scope and the export key's own scope (view all + export own exports only own
 * records; AC-22: without the export key 403). Rows are ordered by createdAt then id. More than
 * EXPORT_MAX_ROWS matching rows answers 422 `export_too_large` (narrow the filters); nothing is written.
 * Body: csv.ts (UTF-8 BOM, CRLF, formula guard); `Content-Type: text/csv; charset=utf-8`,
 * `Content-Disposition: attachment; filename="<exportFileName>"`, `Cache-Control: no-store`.
 * Customer exports include phone numbers and email (owner-approved). Enquiry exports carry the
 * customer's name and primary phone (as the enquiry view does) and no free text (requirements, remarks).
 * Audit CUSTOMERS_EXPORTED / ENQUIRIES_EXPORTED with the row count and the filters, never row data.
 * No supplier cost, rate, margin, payment or passport data is part of any CRM-6 view or export.
 */
import { z } from "zod";
import { assignmentRoleSchema } from "./access.js";
import { calendarDateSchema, idSchema, instantSchema } from "./common.js";
import type { CrmRoute } from "./crm.js";
import { customerListQuerySchema, employeeRefSchema } from "./customers.js";
import { enquiryListQuerySchema } from "./enquiries.js";
import type { PermissionKey } from "./permissions.js";

const reason = z.string().trim().min(5).max(500);

// ---- Assignment history ------------------------------------------------------------------------

export const ASSIGNMENT_HISTORY_KINDS = ["OWNER", "ASSIGNMENT"] as const;

export const assignmentHistoryItemSchema = z
  .strictObject({
    kind: z.enum(ASSIGNMENT_HISTORY_KINDS),
    /** Null for OWNER; the ResourceAssignment role for ASSIGNMENT. */
    role: assignmentRoleSchema.nullable(),
    employee: employeeRefSchema,
    from: instantSchema,
    /** Null while the period is current. */
    to: instantSchema.nullable(),
    /** Who started this period; null for the creation or a system change. */
    changedBy: employeeRefSchema.nullable(),
    reason: z.string().nullable(),
  })
  .refine((i) => (i.kind === "OWNER") === (i.role === null), {
    error: "role is null exactly for owner periods",
    path: ["role"],
  })
  .refine((i) => i.to === null || Date.parse(i.to) >= Date.parse(i.from), {
    error: "a period cannot end before it starts",
    path: ["to"],
  });
export type AssignmentHistoryItem = z.infer<typeof assignmentHistoryItemSchema>;

export const assignmentHistorySchema = z.strictObject({
  items: z.array(assignmentHistoryItemSchema),
});
export type AssignmentHistory = z.infer<typeof assignmentHistorySchema>;

// ---- Handover (reassignment wizard) ---------------------------------------------------------------

export const HANDOVER_TYPES = ["customers", "enquiries", "tasks"] as const;
export type HandoverType = (typeof HANDOVER_TYPES)[number];

/** Needed at scope all to move a type. */
export const HANDOVER_TYPE_PERMISSIONS = {
  customers: "customers.assign",
  enquiries: "enquiries.assign",
  tasks: "followups.assign",
} as const satisfies Record<HandoverType, PermissionKey>;

/** The target must hold this (or be the organisation owner). */
export const HANDOVER_TARGET_PERMISSIONS = {
  customers: "customers.view",
  enquiries: "enquiries.view",
  tasks: "followups.view",
} as const satisfies Record<HandoverType, PermissionKey>;

export const HANDOVER_BUSINESS_RULE_CODES = [
  "handover_target_invalid",
  "assignee_cannot_see_record",
] as const;

const handoverTarget = z.strictObject({ toEmployeeId: idSchema });

export const crmHandoverRequestSchema = z
  .strictObject({
    customers: handoverTarget.optional(),
    enquiries: handoverTarget.optional(),
    tasks: handoverTarget.optional(),
    reason,
  })
  .refine((r) => HANDOVER_TYPES.some((t) => r[t] !== undefined), {
    error: "Choose at least one type to hand over",
  });
export type CrmHandoverRequest = z.infer<typeof crmHandoverRequestSchema>;

const countOf = z.strictObject({ count: z.number().int().min(0) });
export const crmHandoverPreviewSchema = z.strictObject({
  employeeId: idSchema,
  /** Customers the employee owns (archived included). */
  customers: countOf.optional(),
  /** Enquiries the employee owns (archived and closed included). */
  enquiries: countOf.optional(),
  /** OPEN tasks assigned to the employee (private included). */
  tasks: countOf.optional(),
});
export type CrmHandoverPreview = z.infer<typeof crmHandoverPreviewSchema>;

const movedOf = z.strictObject({ moved: z.number().int().min(0) });
export const crmHandoverResultSchema = z.strictObject({
  customers: movedOf.optional(),
  enquiries: movedOf.optional(),
  tasks: movedOf.optional(),
});
export type CrmHandoverResult = z.infer<typeof crmHandoverResultSchema>;

// ---- Exports -----------------------------------------------------------------------------------------

export const EXPORT_MAX_ROWS = 10_000;
export const EXPORT_BUSINESS_RULE_CODES = ["export_too_large"] as const;

const noPaging = { page: true, pageSize: true, sort: true } as const;
export const customerExportQuerySchema = customerListQuerySchema.omit(noPaging);
export type CustomerExportQuery = z.infer<typeof customerExportQuerySchema>;
export const enquiryExportQuerySchema = enquiryListQuerySchema.omit(noPaging);
export type EnquiryExportQuery = z.infer<typeof enquiryExportQuerySchema>;

/**
 * Header row, in order. Phones are E.164, lists are "; "-joined, instants ISO-8601 UTC, dates
 * YYYY-MM-DD, `owner` the owner's name, `archived` true/false.
 */
export const CUSTOMER_EXPORT_COLUMNS = [
  "customerId",
  "displayName",
  "type",
  "phone",
  "alternatePhones",
  "email",
  "city",
  "stateCode",
  "country",
  "gstin",
  "lifecycle",
  "source",
  "tags",
  "owner",
  "archived",
  "createdAt",
  "updatedAt",
] as const;

/** `budgetInr` is the customer's stated budget, rupees with two decimals (csv.ts paiseToRupeesText). */
export const ENQUIRY_EXPORT_COLUMNS = [
  "enquiryId",
  "customer",
  "customerPhone",
  "status",
  "priority",
  "tripType",
  "destinations",
  "startingCity",
  "travelStart",
  "travelEnd",
  "nights",
  "adults",
  "childAges",
  "infants",
  "budgetInr",
  "source",
  "lostReason",
  "owner",
  "archived",
  "createdAt",
  "updatedAt",
] as const;

export const EXPORT_KINDS = ["customers", "enquiries"] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];

/** `<kind>-<Asia/Kolkata date>.csv` */
export function exportFileName(kind: ExportKind, istDate: string): string {
  calendarDateSchema.parse(istDate);
  return `${kind}-${istDate}.csv`;
}

// ---- Routes ------------------------------------------------------------------------------------------

/** Literal paths (export) are matched before `:id`; a non-UUID id is the standard 404 anyway. */
export const CRM_MANAGEMENT_ROUTES: readonly CrmRoute[] = Object.freeze([
  { method: "GET", path: "/customers/:id/assignment-history", permission: "customers.view" },
  { method: "GET", path: "/enquiries/:id/assignment-history", permission: "enquiries.view" },
  { method: "GET", path: "/customers/export", permission: "customers.export" },
  { method: "GET", path: "/enquiries/export", permission: "enquiries.export" },
  { method: "GET", path: "/employees/:id/crm-handover", permission: "employees.view" },
  { method: "POST", path: "/employees/:id/crm-handover", permission: "employees.edit" },
] satisfies CrmRoute[]);
