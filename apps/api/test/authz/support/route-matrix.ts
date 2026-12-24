/**
 * ORC-004 route matrix: the single, reviewed statement of how every API route is guarded.
 *
 * `inventory.authz.spec.ts` compares this table with the routes the real application registers, so
 * adding a route, removing one, or changing its guard, permission or pending-session allowance
 * fails the suite until this table (and therefore the security review) is updated.
 *
 * Each entry also carries a valid sample request, so the matrix tests reach the guard and the
 * service-level checks with well-formed input (a 400 from validation would hide an authz bug).
 */
import { randomUUID } from "node:crypto";
import type { PermissionKey } from "@ghar/contracts";

export type Guard =
  | { kind: "public" }
  | { kind: "authenticated" }
  | { kind: "owner" }
  | { kind: "permission"; permission: PermissionKey };

/** Which record a route's `:id` refers to. */
export type IdKind =
  | "employee"
  | "department"
  | "template"
  | "assignment"
  | "audit"
  | "taxRule"
  | "gstRegistration"
  | "customer"
  | "accessRequest"
  | "traveller"
  | "note"
  | "enquiry"
  | "task"
  | "hotelSupplier"
  | "vendor"
  | "supplier"
  | "hotel"
  | "hotelRoom"
  | "hotelContract"
  | "hotelRate"
  | "hotelAvailability"
  | "vehicleRate"
  | "vehicleAvailability"
  | "vehicle"
  | "destination"
  | "itinerary"
  | "itineraryTemplate"
  | "quotation"
  | "booking"
  | "payment"
  | "invoice"
  | "creditNote"
  | "supplierBill"
  | "supplierPayment";

/** Ids a sample request may reference inside its body or query (always in the caller's org). */
export interface SampleRefs {
  employee: string;
  otherEmployee: string;
  department: string;
  otherDepartment: string;
  template: string;
  resourceId: string;
  /** A customer of the caller's organisation (the enquiry sample customer). */
  customer: string;
  /** An enquiry of the caller's organisation (the itinerary sample enquiry). */
  enquiry: string;
  /** An itinerary option of the caller's organisation (the quotation sample; it already has one). */
  itinerary: string;
  /** A DRAFT quotation of the caller's organisation (booking requests: 422 version_not_approved). */
  quotation: string;
  /** A HOTEL supplier of the caller's organisation (hotel sample requests). */
  hotelSupplier: string;
  /** A TRANSPORT supplier of the caller's organisation (vehicle sample requests). */
  vendor: string;
  /** A room category of the caller's organisation's sample hotel (rate sample requests). */
  hotelRoom: string;
  /** A supplier service of the sample booking (`:serviceId` in the BOOK-002 routes). */
  bookingService: string;
}

/**
 * How a logged-in employee holding NO grants is treated:
 * - "denied": 403 FORBIDDEN (by the guard, or by the service for `<module>.assign` routes)
 * - "self": self-service route open to every authenticated user (own session, own account)
 */
export type NoGrantOutcome = "denied" | "self";

export interface RouteSpec {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  guard: Guard;
  /** Accepts a password-only (TOTP pending) session. */
  allowPending: boolean;
  idKind?: IdKind;
  /**
   * Status a fully privileged caller gets on the sample records, when it is not 200 (default: 200, or 403
   * for owner routes). The sample quotation is a DRAFT: its customer view, PDF and share answer 422
   * (version_not_approved), its PDF is not generated (404) and the sample has no share (404).
   */
  okStatus?: number;
  noGrant: NoGrantOutcome;
  /** Permission the service demands for `authenticated` routes guarded in code. */
  serviceRequires?: string;
  query?: (r: SampleRefs) => string;
  body?: (r: SampleRefs) => unknown;
}

const reason = "ORC-004 security suite";
const P = (permission: PermissionKey): Guard => ({ kind: "permission", permission });
const AUTH: Guard = { kind: "authenticated" };
const OWNER: Guard = { kind: "owner" };
const PUBLIC: Guard = { kind: "public" };

const route = (
  method: RouteSpec["method"],
  path: string,
  guard: Guard,
  extra: Partial<Omit<RouteSpec, "method" | "path" | "guard">> = {},
): RouteSpec => ({
  method,
  path,
  guard,
  allowPending: false,
  noGrant: guard.kind === "public" ? "self" : "denied",
  ...extra,
});

/** A random Indian mobile number (10 digits, starts with 9), unique enough per call. */
export const randomMobile = (): string =>
  `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;

/** A valid draft tax rule body (unique code each call). */
export const sampleTaxRule = () => ({
  code: `MATRIX_${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
  name: "Matrix rule",
  taxType: "GST",
  side: "SUPPLIER",
  supplyModels: [],
  categories: [],
  sac: null,
  rateBps: 500,
  itcPolicy: "NONE",
  valuationMethod: "FULL_VALUE",
  posMethod: null,
  conditions: {},
  effectiveFrom: "2026-01-01",
  effectiveTo: null,
  notificationRef: null,
  reason,
});

/** A valid transport rate body (PER_DAY, no charges), on the given dates. */
const sampleTransportRate = (validFrom: string, validTo: string) => ({
  basis: "PER_DAY",
  name: "Matrix day rate",
  validFrom,
  validTo,
  days: [1, 2, 3, 4, 5, 6, 7],
  currency: "INR",
  amountMinor: "1000",
  includedKm: null,
  extraKmMinor: null,
  charges: [],
  taxInclusive: true,
});
/** A valid ACTIVE rate body for one room (EP, no contract), on the given dates. */
const sampleRate = (roomCategoryId: string, validFrom: string, validTo: string) => ({
  roomCategoryId,
  mealPlan: "EP",
  seasonName: "Matrix season",
  validFrom,
  validTo,
  days: [1, 2, 3, 4, 5, 6, 7],
  currency: "INR",
  singleMinor: "1000",
  doubleMinor: "2000",
  extraAdultMinor: null,
  childWithBedMinor: null,
  childNoBedMinor: null,
  taxInclusive: true,
  contractId: null,
});

export const ROUTES: readonly RouteSpec[] = [
  // ---- public ----
  route("GET", "/health", PUBLIC),
  route("POST", "/auth/login", PUBLIC, {
    body: () => ({ email: "nobody@ghar.test", password: "irrelevant-password" }),
  }),
  route("POST", "/auth/activate", PUBLIC, {
    body: () => ({ token: "x".repeat(43), password: "a long enough new password" }),
  }),

  // ---- authenticated self-service ----
  route("GET", "/me", AUTH, { noGrant: "self" }),
  route("GET", "/auth/csrf", AUTH, { allowPending: true, noGrant: "self" }),
  route("POST", "/auth/logout", AUTH, { allowPending: true, noGrant: "self" }),
  route("POST", "/auth/totp/enroll/start", AUTH, { allowPending: true, noGrant: "self" }),
  route("POST", "/auth/totp/enroll/confirm", AUTH, {
    allowPending: true,
    noGrant: "self",
    body: () => ({ code: "000000" }),
  }),
  route("POST", "/auth/totp/verify", AUTH, {
    allowPending: true,
    noGrant: "self",
    body: () => ({ code: "000000" }),
  }),
  route("POST", "/auth/password/change", AUTH, {
    noGrant: "self",
    body: () => ({ currentPassword: "wrong password", newPassword: "another long new password" }),
  }),

  // ---- assignments: authenticated at the guard, `<module>.assign` / `.view` enforced in service ----
  route("POST", "/assignments", AUTH, {
    serviceRequires: "hotels.assign",
    body: (r) => ({ resourceType: "HOTEL", resourceId: r.resourceId, employeeId: r.employee }),
  }),
  route("GET", "/assignments", AUTH, {
    serviceRequires: "hotels.view",
    query: (r) => `?resourceType=HOTEL&resourceId=${r.resourceId}`,
  }),
  route("POST", "/assignments/:id/end", AUTH, {
    idKind: "assignment",
    serviceRequires: "hotels.assign",
    body: () => ({ reason }),
  }),
  route("POST", "/assignments/:id/transfer", AUTH, {
    idKind: "assignment",
    serviceRequires: "hotels.assign",
    body: (r) => ({ toEmployeeId: r.otherEmployee, reason }),
  }),
  route("POST", "/assignments/bulk-transfer", AUTH, {
    serviceRequires: "hotels.assign",
    body: (r) => ({
      fromEmployeeId: r.employee,
      toEmployeeId: r.otherEmployee,
      resourceTypes: ["HOTEL"],
      reason,
    }),
  }),

  // ---- owner only ----
  route("GET", "/access-review/employees/:id", OWNER, { idKind: "employee" }),
  route("POST", "/access-review/employees/:id/reviewed", OWNER, {
    idKind: "employee",
    body: () => ({ notes: "reviewed" }),
  }),
  route("GET", "/audit-logs", OWNER),
  route("GET", "/audit-logs/:id", OWNER, { idKind: "audit" }),
  route("POST", "/permission-templates", OWNER, {
    body: () => ({
      name: `Matrix template ${Math.random().toString(36).slice(2, 8)}`,
      grants: [],
      sensitive: [],
      maxDiscountBps: 0,
      reason,
    }),
  }),
  route("PUT", "/permission-templates/:id", OWNER, {
    idKind: "template",
    body: () => ({
      name: `Matrix template ${Math.random().toString(36).slice(2, 8)}`,
      grants: [],
      sensitive: [],
      maxDiscountBps: 0,
      reason,
    }),
  }),

  // ---- dashboard (BE-006, D-059): sections inside follow employees.view scope / owner ----
  route("GET", "/dashboard/summary", P("dashboard.view")),

  // ---- departments ----
  route("GET", "/departments", P("employees.view")),
  route("POST", "/departments", P("employees.create"), {
    body: () => ({ name: "Matrix Dept", code: "MATRIX" }),
  }),
  route("PATCH", "/departments/:id", P("employees.edit"), {
    idKind: "department",
    body: () => ({ name: "Renamed by matrix", reason }),
  }),
  route("POST", "/departments/:id/archive", P("employees.edit"), {
    idKind: "department",
    body: () => ({ reason }),
  }),
  route("GET", "/departments/:id/members", P("employees.view"), { idKind: "department" }),

  // ---- employees ----
  route("GET", "/employees", P("employees.view")),
  route("POST", "/employees/invite", P("employees.create"), {
    body: (r) => ({
      name: "Matrix Invitee",
      email: `matrix-${Math.random().toString(36).slice(2, 8)}@ghar.test`,
      primaryDepartmentId: r.department,
    }),
  }),
  route("GET", "/employees/:id", P("employees.view"), { idKind: "employee" }),
  route("PATCH", "/employees/:id", P("employees.edit"), {
    idKind: "employee",
    body: () => ({ designation: "Changed by matrix", reason }),
  }),
  route("GET", "/employees/:id/activation", P("employees.view"), { idKind: "employee" }),
  // ANL-001-BE (D-097, AC-16): employee performance, record scope by the employee scope rule.
  route("GET", "/employees/:id/performance", P("reports.view"), {
    idKind: "employee",
    query: () => "?from=2026-11-01&to=2026-11-30",
  }),
  route("GET", "/reports/employee-performance", P("reports.view"), {
    query: () => "?from=2026-11-01&to=2026-11-30",
  }),
  // ANL-002-BE (D-098): business summary by department; own/assigned scope is refused (403 naming reports.view).
  route("GET", "/reports/business-summary", P("reports.view"), {
    query: () => "?from=2026-11-01&to=2026-11-30",
  }),
  route("POST", "/employees/:id/deactivate", P("employees.edit"), {
    idKind: "employee",
    body: () => ({ reason }),
  }),
  route("POST", "/employees/:id/reactivate", P("employees.edit"), {
    idKind: "employee",
    body: () => ({ reason }),
  }),
  route("POST", "/employees/:id/invitation/reissue", P("employees.create"), {
    idKind: "employee",
  }),
  route("GET", "/employees/:id/access", P("employees.view"), { idKind: "employee" }),
  route("PUT", "/employees/:id/access", P("employees.edit"), {
    idKind: "employee",
    body: () => ({
      grants: [{ module: "hotels", action: "view", scope: "assigned" }],
      sensitive: [],
      maxDiscountBps: 0,
      expectedPermissionsVersion: 0,
      reason,
    }),
  }),
  route("POST", "/employees/:id/access/preview", P("employees.edit"), {
    idKind: "employee",
    body: () => ({ source: "explicit", grants: [], sensitive: [], maxDiscountBps: 0 }),
  }),
  route("POST", "/employees/:id/access/apply-template", P("employees.edit"), {
    idKind: "employee",
    body: (r) => ({ templateId: r.template, expectedPermissionsVersion: 0, reason }),
  }),
  route("POST", "/employees/:id/access/copy-from", P("employees.edit"), {
    idKind: "employee",
    body: (r) => ({ sourceEmployeeId: r.otherEmployee, expectedPermissionsVersion: 0, reason }),
  }),
  route("GET", "/employees/:id/assignments", P("employees.view"), { idKind: "employee" }),
  route("PUT", "/employees/:id/departments", P("employees.edit"), {
    idKind: "employee",
    body: (r) => ({
      primaryDepartmentId: r.department,
      additionalDepartmentIds: [r.otherDepartment],
      reason,
    }),
  }),
  route("GET", "/employees/:id/departments/history", P("employees.view"), { idKind: "employee" }),
  // CRM-6 (D-083): the leaver handover. The preview needs employees.view; the move needs employees.edit
  // plus the assign key of each requested type at scope all (checked by the service).
  route("GET", "/employees/:id/crm-handover", P("employees.view"), { idKind: "employee" }),
  route("POST", "/employees/:id/crm-handover", P("employees.edit"), {
    idKind: "employee",
    body: (r) => ({ customers: { toEmployeeId: r.otherEmployee }, reason }),
  }),

  // ---- permission templates ----
  route("GET", "/permission-templates", P("employees.view")),
  route("GET", "/permission-templates/:id", P("employees.view"), { idKind: "template" }),
  route("POST", "/permission-templates/:id/reapply", P("employees.edit"), {
    idKind: "template",
    body: (r) => ({ employeeIds: [r.employee], reason }),
  }),

  // ---- CRM-1: customers, phone deduplication, access requests (D-060…D-065) ----
  route("GET", "/customers", P("customers.view")),
  // CRM-6 (D-083): the export is declared before /customers/:id, as in the controller.
  route("GET", "/customers/export", P("customers.export")),
  route("POST", "/customers", P("customers.create"), {
    body: () => ({ type: "INDIVIDUAL", displayName: "Matrix customer", phone: randomMobile() }),
  }),
  route("GET", "/customers/lookup", P("customers.create"), {
    query: () => "?phone=%2B919876543210",
  }),
  route("GET", "/customers/:id", P("customers.view"), { idKind: "customer" }),
  route("GET", "/customers/:id/timeline", P("customers.view"), { idKind: "customer" }),
  route("GET", "/customers/:id/assignment-history", P("customers.view"), { idKind: "customer" }),
  route("PATCH", "/customers/:id", P("customers.edit"), {
    idKind: "customer",
    body: () => ({ expectedVersion: 1, displayName: "Matrix edit" }),
  }),
  route("POST", "/customers/:id/archive", P("customers.delete"), {
    idKind: "customer",
    body: () => ({ reason }),
  }),
  route("POST", "/customers/:id/restore", P("customers.delete"), {
    idKind: "customer",
    body: () => ({ reason }),
  }),
  route("GET", "/customers/owner-candidates", P("customers.assign")),
  route("GET", "/customers/:id/transfer-candidates", P("customers.assign"), {
    idKind: "customer",
  }),
  route("POST", "/customers/:id/owner", P("customers.assign"), {
    idKind: "customer",
    body: (r) => ({ employeeId: r.employee, reason, expectedVersion: 1 }),
  }),
  route("POST", "/customer-access-requests", P("customers.create"), {
    body: () => ({ phone: randomMobile(), reason }),
  }),
  route("GET", "/customer-access-requests/mine", P("customers.create")),
  route("POST", "/customer-access-requests/:id/cancel", P("customers.create"), {
    idKind: "accessRequest",
  }),
  route("GET", "/customer-access-requests", P("customers.assign")),
  route("POST", "/customer-access-requests/:id/approve", P("customers.assign"), {
    idKind: "accessRequest",
    body: () => ({ note: reason }),
  }),
  route("POST", "/customer-access-requests/:id/reject", P("customers.assign"), {
    idKind: "accessRequest",
    body: () => ({ note: reason }),
  }),

  // ---- CRM-3: travellers, preferences, interactions, notes (D-070) ----
  route("GET", "/customers/:id/travellers", P("customers.view"), { idKind: "customer" }),
  route("POST", "/customers/:id/travellers", P("customers.edit"), {
    idKind: "customer",
    body: () => ({ name: "Matrix traveller", relation: "SELF" }),
  }),
  route("PATCH", "/travellers/:id", P("customers.edit"), {
    idKind: "traveller",
    body: () => ({ expectedVersion: 1, name: "Matrix traveller edit" }),
  }),
  route("POST", "/travellers/:id/archive", P("customers.edit"), {
    idKind: "traveller",
    body: () => ({ expectedVersion: 1 }),
  }),
  route("POST", "/travellers/:id/restore", P("customers.edit"), {
    idKind: "traveller",
    body: () => ({ expectedVersion: 1 }),
  }),
  route("GET", "/customers/:id/preferences", P("customers.view"), { idKind: "customer" }),
  route("PUT", "/customers/:id/preferences", P("customers.edit"), {
    idKind: "customer",
    body: () => ({ expectedVersion: 0, mealPlan: "CP" }),
  }),
  route("GET", "/customers/:id/interactions", P("crm.view"), { idKind: "customer" }),
  route("POST", "/customers/:id/interactions", P("crm.create"), {
    idKind: "customer",
    body: () => ({
      channel: "CALL",
      direction: "OUTBOUND",
      summary: "Matrix call",
      occurredAt: "2026-01-01T10:00:00.000Z",
    }),
  }),
  route("GET", "/customers/:id/notes", P("crm.view"), { idKind: "customer" }),
  route("POST", "/customers/:id/notes", P("crm.create"), {
    idKind: "customer",
    body: () => ({ body: "Matrix note", visibility: "RECORD" }),
  }),
  route("PATCH", "/notes/:id", P("crm.edit"), {
    idKind: "note",
    body: () => ({ expectedVersion: 1, body: "Matrix note edit" }),
  }),

  // ---- CRM-4-BE: enquiries, owner, timeline, enquiry notes (D-072) ----
  route("GET", "/enquiries", P("enquiries.view")),
  route("GET", "/enquiries/export", P("enquiries.export")),
  route("POST", "/enquiries", P("enquiries.create"), {
    body: (r) => ({ customerId: r.customer, destinations: ["Goa"], adults: 2 }),
  }),
  route("GET", "/enquiries/owner-candidates", P("enquiries.assign")),
  route("GET", "/enquiries/:id", P("enquiries.view"), { idKind: "enquiry" }),
  route("PATCH", "/enquiries/:id", P("enquiries.edit"), {
    idKind: "enquiry",
    body: () => ({ expectedVersion: 1, adults: 3 }),
  }),
  route("POST", "/enquiries/:id/status", P("enquiries.edit"), {
    idKind: "enquiry",
    body: () => ({ expectedVersion: 1, to: "CONTACTED" }),
  }),
  route("POST", "/enquiries/:id/archive", P("enquiries.delete"), {
    idKind: "enquiry",
    body: () => ({ reason }),
  }),
  route("POST", "/enquiries/:id/restore", P("enquiries.delete"), {
    idKind: "enquiry",
    body: () => ({ reason }),
  }),
  route("POST", "/enquiries/:id/owner", P("enquiries.assign"), {
    idKind: "enquiry",
    body: (r) => ({ employeeId: r.employee, reason, expectedVersion: 1 }),
  }),
  route("GET", "/enquiries/:id/transfer-candidates", P("enquiries.assign"), {
    idKind: "enquiry",
  }),
  route("GET", "/enquiries/:id/timeline", P("enquiries.view"), { idKind: "enquiry" }),
  route("GET", "/enquiries/:id/assignment-history", P("enquiries.view"), { idKind: "enquiry" }),
  route("GET", "/enquiries/:id/notes", P("crm.view"), { idKind: "enquiry" }),
  route("POST", "/enquiries/:id/notes", P("crm.create"), {
    idKind: "enquiry",
    body: () => ({ body: "Matrix enquiry note", visibility: "RECORD" }),
  }),

  // ---- CRM-5-BE: follow-up and general tasks (D-081). The sample task is owned by the owner (scope all).
  // Mutating routes are denied by the guard before their body is read; the audit suite runs them for real.
  route("GET", "/tasks", P("followups.view"), { query: () => "?view=all" }),
  route("POST", "/tasks", P("followups.create"), {
    body: (r) => ({ type: "FOLLOW_UP", title: "Matrix follow-up", customerId: r.customer }),
  }),
  route("GET", "/tasks/assignee-candidates", P("followups.assign")),
  route("GET", "/tasks/:id", P("followups.view"), { idKind: "task" }),
  route("PATCH", "/tasks/:id", P("followups.edit"), {
    idKind: "task",
    body: () => ({ expectedVersion: 1, title: "Matrix follow-up edited" }),
  }),
  route("POST", "/tasks/:id/complete", P("followups.edit"), {
    idKind: "task",
    body: () => ({ expectedVersion: 1, outcome: "Matrix outcome" }),
  }),
  route("POST", "/tasks/:id/cancel", P("followups.delete"), {
    idKind: "task",
    body: () => ({ expectedVersion: 1, reason: "Matrix cancel reason" }),
  }),
  route("POST", "/tasks/:id/assignee", P("followups.assign"), {
    idKind: "task",
    body: (r) => ({ expectedVersion: 1, assigneeId: r.otherEmployee }),
  }),

  // ---- SUP-1-BE: supplier directory, three families (D-027, D-056, D-073) ----
  route("GET", "/hotel-suppliers", P("hotels.view")),
  route("POST", "/hotel-suppliers", P("hotels.create"), {
    body: () => ({ category: "HOTEL", name: "Matrix hotel" }),
  }),
  route("GET", "/hotel-suppliers/:id", P("hotels.view"), { idKind: "hotelSupplier" }),
  route("PATCH", "/hotel-suppliers/:id", P("hotels.edit"), {
    idKind: "hotelSupplier",
    body: () => ({ expectedVersion: 1, name: "Matrix hotel edit" }),
  }),
  route("POST", "/hotel-suppliers/:id/archive", P("hotels.delete"), {
    idKind: "hotelSupplier",
    body: () => ({ reason }),
  }),
  route("POST", "/hotel-suppliers/:id/restore", P("hotels.delete"), {
    idKind: "hotelSupplier",
    body: () => ({ reason }),
  }),
  route("POST", "/hotel-suppliers/:id/gst-verification", P("hotels.approve"), {
    idKind: "hotelSupplier",
    body: () => ({ expectedVersion: 1, verified: false, reason }),
  }),
  route("GET", "/transport/vendors", P("transport.view")),
  route("POST", "/transport/vendors", P("transport.create"), {
    body: () => ({ category: "TRANSPORT", name: "Matrix vendor" }),
  }),
  route("GET", "/transport/vendors/:id", P("transport.view"), { idKind: "vendor" }),
  route("PATCH", "/transport/vendors/:id", P("transport.edit"), {
    idKind: "vendor",
    body: () => ({ expectedVersion: 1, name: "Matrix vendor edit" }),
  }),
  route("POST", "/transport/vendors/:id/archive", P("transport.delete"), {
    idKind: "vendor",
    body: () => ({ reason }),
  }),
  route("POST", "/transport/vendors/:id/restore", P("transport.delete"), {
    idKind: "vendor",
    body: () => ({ reason }),
  }),
  route("POST", "/transport/vendors/:id/gst-verification", P("transport.approve"), {
    idKind: "vendor",
    body: () => ({ expectedVersion: 1, verified: false, reason }),
  }),
  route("GET", "/suppliers", P("suppliers.view")),
  route("POST", "/suppliers", P("suppliers.create"), {
    body: () => ({ category: "ACTIVITY", name: "Matrix activity" }),
  }),
  route("GET", "/suppliers/:id", P("suppliers.view"), { idKind: "supplier" }),
  route("PATCH", "/suppliers/:id", P("suppliers.edit"), {
    idKind: "supplier",
    body: () => ({ expectedVersion: 1, name: "Matrix activity edit" }),
  }),
  route("POST", "/suppliers/:id/archive", P("suppliers.delete"), {
    idKind: "supplier",
    body: () => ({ reason }),
  }),
  route("POST", "/suppliers/:id/restore", P("suppliers.delete"), {
    idKind: "supplier",
    body: () => ({ reason }),
  }),
  route("POST", "/suppliers/:id/gst-verification", P("suppliers.approve"), {
    idKind: "supplier",
    body: () => ({ expectedVersion: 1, verified: false, reason }),
  }),

  // ---- ENG-1-BE: hotel and vehicle catalogue, cost-free selection (D-074) ----
  route("GET", "/hotels", P("hotels.view")),
  route("POST", "/hotels", P("hotels.create"), {
    body: (r) => ({ supplierId: r.hotelSupplier, name: "Matrix hotel", city: "Jaipur" }),
  }),
  route("GET", "/hotels/:id", P("hotels.view"), { idKind: "hotel" }),
  route("PATCH", "/hotels/:id", P("hotels.edit"), {
    idKind: "hotel",
    body: () => ({ expectedVersion: 1, name: "Matrix hotel edit" }),
  }),
  route("POST", "/hotels/:id/archive", P("hotels.delete"), {
    idKind: "hotel",
    body: () => ({ reason }),
  }),
  route("POST", "/hotels/:id/restore", P("hotels.delete"), {
    idKind: "hotel",
    body: () => ({ reason }),
  }),
  // ---- SUP-2-BE: hotel rooms, availability, contracts and seasonal rates (D-085) ----
  // Contract and rate routes also need sensitive.hotel_rates (checked in the service, 403 naming it).
  route("GET", "/hotels/:id/rooms", P("hotels.view"), { idKind: "hotel" }),
  route("POST", "/hotels/:id/rooms", P("hotels.edit"), {
    idKind: "hotel",
    body: () => ({ name: "Matrix room", maxAdults: 2, maxChildren: 0, maxOccupancy: 2 }),
  }),
  route("PATCH", "/hotel-rooms/:id", P("hotels.edit"), {
    idKind: "hotelRoom",
    body: () => ({ expectedVersion: 1, name: "Matrix room edit" }),
  }),
  route("POST", "/hotel-rooms/:id/archive", P("hotels.edit"), {
    idKind: "hotelRoom",
    body: () => ({ expectedVersion: 1, reason }),
  }),
  route("POST", "/hotel-rooms/:id/restore", P("hotels.edit"), {
    idKind: "hotelRoom",
    body: () => ({ expectedVersion: 1, reason }),
  }),
  route("GET", "/hotels/:id/availability", P("hotels.view"), {
    idKind: "hotel",
    query: () => "?from=2027-06-01&to=2027-06-30",
  }),
  route("POST", "/hotels/:id/availability", P("hotels.edit"), {
    idKind: "hotel",
    body: () => ({
      roomCategoryId: null,
      dateFrom: "2027-07-01",
      dateTo: "2027-07-02",
      status: "STOP_SALE",
    }),
  }),
  route("POST", "/hotel-availability/:id/remove", P("hotels.edit"), {
    idKind: "hotelAvailability",
  }),
  route("GET", "/hotels/:id/contracts", P("hotels.view"), {
    idKind: "hotel",
    serviceRequires: "sensitive.hotel_rates",
  }),
  route("POST", "/hotels/:id/contracts", P("hotels.edit"), {
    idKind: "hotel",
    serviceRequires: "sensitive.hotel_rates",
    body: () => ({ name: "Matrix contract", validFrom: "2028-01-01", validTo: "2028-12-31" }),
  }),
  route("PATCH", "/hotel-contracts/:id", P("hotels.edit"), {
    idKind: "hotelContract",
    serviceRequires: "sensitive.hotel_rates",
    body: () => ({ expectedVersion: 1, name: "Matrix contract edit" }),
  }),
  route("POST", "/hotel-contracts/:id/cancel", P("hotels.edit"), {
    idKind: "hotelContract",
    serviceRequires: "sensitive.hotel_rates",
    body: () => ({ expectedVersion: 1, reason }),
  }),
  route("GET", "/hotels/:id/rates", P("hotels.view"), {
    idKind: "hotel",
    serviceRequires: "sensitive.hotel_rates",
  }),
  route("POST", "/hotels/:id/rates", P("hotels.edit"), {
    idKind: "hotel",
    serviceRequires: "sensitive.hotel_rates",
    body: (r) => sampleRate(r.hotelRoom, "2029-01-01", "2029-01-02"),
  }),
  route("GET", "/hotel-rates/:id/history", P("hotels.view"), {
    idKind: "hotelRate",
    serviceRequires: "sensitive.hotel_rates",
  }),
  route("POST", "/hotel-rates/:id/revise", P("hotels.edit"), {
    idKind: "hotelRate",
    serviceRequires: "sensitive.hotel_rates",
    body: (r) => ({
      expectedVersion: 1,
      reason,
      rate: sampleRate(r.hotelRoom, "2029-02-01", "2029-02-02"),
    }),
  }),
  route("POST", "/hotel-rates/:id/retire", P("hotels.edit"), {
    idKind: "hotelRate",
    serviceRequires: "sensitive.hotel_rates",
    body: () => ({ expectedVersion: 1, reason }),
  }),
  // ---- SUP-3-BE: vehicle rates with extra charges, and vehicle availability (D-086) ----
  // Rate routes also need sensitive.transport_costs (checked in the service, 403 naming it).
  route("GET", "/transport/vehicles/:id/availability", P("transport.view"), {
    idKind: "vehicle",
    query: () => "?from=2027-06-01&to=2027-06-30",
  }),
  route("POST", "/transport/vehicles/:id/availability", P("transport.edit"), {
    idKind: "vehicle",
    body: () => ({ dateFrom: "2027-07-01", dateTo: "2027-07-02", status: "UNAVAILABLE" }),
  }),
  route("POST", "/transport-availability/:id/remove", P("transport.edit"), {
    idKind: "vehicleAvailability",
  }),
  route("GET", "/transport/vehicles/:id/rates", P("transport.view"), {
    idKind: "vehicle",
    serviceRequires: "sensitive.transport_costs",
  }),
  route("POST", "/transport/vehicles/:id/rates", P("transport.edit"), {
    idKind: "vehicle",
    serviceRequires: "sensitive.transport_costs",
    body: () => sampleTransportRate("2029-01-01", "2029-01-02"),
  }),
  route("GET", "/transport-rates/:id/history", P("transport.view"), {
    idKind: "vehicleRate",
    serviceRequires: "sensitive.transport_costs",
  }),
  route("POST", "/transport-rates/:id/revise", P("transport.edit"), {
    idKind: "vehicleRate",
    serviceRequires: "sensitive.transport_costs",
    body: () => ({
      expectedVersion: 1,
      reason,
      rate: sampleTransportRate("2029-02-01", "2029-02-02"),
    }),
  }),
  route("POST", "/transport-rates/:id/retire", P("transport.edit"), {
    idKind: "vehicleRate",
    serviceRequires: "sensitive.transport_costs",
    body: () => ({ expectedVersion: 1, reason }),
  }),
  route("GET", "/transport/vehicles", P("transport.view")),
  route("POST", "/transport/vehicles", P("transport.create"), {
    body: (r) => ({
      supplierId: r.vendor,
      name: "Matrix vehicle",
      vehicleType: "SEDAN",
      seats: 4,
      baseCity: "Jaipur",
    }),
  }),
  route("GET", "/transport/vehicles/:id", P("transport.view"), { idKind: "vehicle" }),
  route("PATCH", "/transport/vehicles/:id", P("transport.edit"), {
    idKind: "vehicle",
    body: () => ({ expectedVersion: 1, name: "Matrix vehicle edit" }),
  }),
  route("POST", "/transport/vehicles/:id/archive", P("transport.delete"), {
    idKind: "vehicle",
    body: () => ({ reason }),
  }),
  route("POST", "/transport/vehicles/:id/restore", P("transport.delete"), {
    idKind: "vehicle",
    body: () => ({ reason }),
  }),
  route("GET", "/catalog/selection/hotels", P("itineraries.create")),
  route("GET", "/catalog/selection/hotels/:id", P("itineraries.create"), { idKind: "hotel" }),
  route("GET", "/catalog/selection/vehicles", P("itineraries.create")),
  route("GET", "/catalog/selection/vehicles/:id", P("itineraries.create"), { idKind: "vehicle" }),

  // ---- ENG-2-BE: itinerary builder, alternatives per enquiry (D-075) ----
  route("GET", "/itineraries", P("itineraries.view"), {
    query: (r) => `?enquiryId=${r.enquiry}`,
  }),
  route("POST", "/itineraries", P("itineraries.create"), {
    body: (r) => ({
      enquiryId: r.enquiry,
      title: "Matrix option",
      destinations: ["Goa"],
      nights: 0,
      adults: 2,
    }),
  }),
  route("GET", "/itineraries/:id", P("itineraries.view"), { idKind: "itinerary" }),
  route("PATCH", "/itineraries/:id", P("itineraries.edit"), {
    idKind: "itinerary",
    body: () => ({ expectedVersion: 1, title: "Matrix option edit" }),
  }),
  route("PUT", "/itineraries/:id/days", P("itineraries.edit"), {
    idKind: "itinerary",
    body: () => ({ expectedVersion: 1, days: [] }),
  }),
  route("POST", "/itineraries/:id/duplicate", P("itineraries.create"), {
    idKind: "itinerary",
    body: () => ({}),
  }),
  route("POST", "/itineraries/:id/archive", P("itineraries.delete"), {
    idKind: "itinerary",
    body: () => ({ expectedVersion: 1, reason }),
  }),
  route("POST", "/itineraries/:id/restore", P("itineraries.delete"), {
    idKind: "itinerary",
    body: () => ({ expectedVersion: 1, reason }),
  }),

  // ---- QUO-001-BE: quotation engine, one per itinerary option, numbered versions (D-076) ----
  route("GET", "/quotations", P("quotations.view"), {
    query: (r) => `?enquiryId=${r.enquiry}`,
  }),
  route("POST", "/quotations", P("quotations.create"), {
    body: (r) => ({ itineraryId: r.itinerary }),
  }),
  route("GET", "/quotations/:id", P("quotations.view"), { idKind: "quotation" }),
  route("GET", "/quotations/:id/versions/:versionNo", P("quotations.view"), {
    idKind: "quotation",
  }),
  route("GET", "/quotations/:id/versions/:versionNo/customer-view", P("quotations.view"), {
    idKind: "quotation",
    okStatus: 422,
  }),
  route("PUT", "/quotations/:id/draft/pricing", P("quotations.edit"), {
    idKind: "quotation",
    body: () => ({
      expectedVersion: 1,
      lines: [
        {
          category: "ACTIVITY",
          description: "Matrix line",
          quantity: 1,
          unitCost: { currency: "INR", amountMinor: "100000" },
          supplierTaxRuleCode: null,
          supplierPriceIncludesTax: false,
          markup: { kind: "bps", bps: 1000 },
        },
      ],
    }),
  }),
  route("PATCH", "/quotations/:id/draft/content", P("quotations.edit"), {
    idKind: "quotation",
    body: () => ({ expectedVersion: 1, termsText: "Matrix terms" }),
  }),
  route("POST", "/quotations/:id/finalize", P("quotations.edit"), {
    idKind: "quotation",
    body: () => ({ expectedVersion: 1 }),
  }),
  route("POST", "/quotations/:id/approve", P("quotations.approve"), {
    idKind: "quotation",
    body: () => ({ expectedVersion: 1 }),
  }),
  route("POST", "/quotations/:id/reject", P("quotations.approve"), {
    idKind: "quotation",
    body: () => ({ expectedVersion: 1, comment: "Matrix rejection" }),
  }),
  route("POST", "/quotations/:id/revise", P("quotations.edit"), {
    idKind: "quotation",
    body: () => ({ expectedVersion: 1 }),
  }),
  // ---- QUO-002-BE: quotation PDF and manual WhatsApp sharing (D-077) ----
  route("POST", "/quotations/:id/versions/:versionNo/pdf", P("quotations.view"), {
    idKind: "quotation",
    okStatus: 422,
  }),
  route("GET", "/quotations/:id/versions/:versionNo/pdf", P("quotations.view"), {
    idKind: "quotation",
    okStatus: 404,
  }),
  route("GET", "/quotations/:id/shares", P("quotations.view"), { idKind: "quotation" }),
  route("POST", "/quotations/:id/versions/:versionNo/shares/whatsapp", P("quotations.edit"), {
    idKind: "quotation",
    okStatus: 422,
    body: () => ({}),
  }),
  route("POST", "/quotations/:id/shares/:shareId/mark-shared", P("quotations.edit"), {
    idKind: "quotation",
    okStatus: 404,
  }),

  // ---- BOOK-001-BE: bookings (D-078). The sample booking is a real conversion (APPROVED version). The
  // privileged PATCH and status calls use a version that never matches (409), so the sample never changes.
  route("GET", "/bookings", P("bookings.view")),
  route("POST", "/bookings", P("bookings.create"), {
    okStatus: 422,
    body: (r) => ({
      quotationId: r.quotation,
      versionNo: 1,
      acceptance: {
        customerConfirmed: true,
        acceptedAt: "2026-12-01T10:00:00.000Z",
        channel: "WHATSAPP",
      },
    }),
  }),
  route("GET", "/bookings/:id", P("bookings.view"), { idKind: "booking" }),
  route("PATCH", "/bookings/:id", P("bookings.edit"), {
    idKind: "booking",
    okStatus: 409,
    body: () => ({ expectedVersion: 99, arrivalDetails: "Matrix arrival" }),
  }),
  route("POST", "/bookings/:id/status", P("bookings.edit"), {
    idKind: "booking",
    okStatus: 409,
    body: () => ({ expectedVersion: 99, to: "CONFIRMED" }),
  }),

  // ---- BOOK-002-BE: supplier confirmations (D-090). The sample booking's services; the privileged PATCH and
  // status calls use a version that never matches (409), so the sample service never changes. A privileged
  // POST adds a manual service to the sample booking.
  route("GET", "/bookings/:id/services", P("operations.view"), { idKind: "booking" }),
  route("POST", "/bookings/:id/services", P("operations.create"), {
    idKind: "booking",
    okStatus: 201,
    body: () => ({ category: "OTHER", description: "Matrix service", quantity: 1 }),
  }),
  route("PATCH", "/bookings/:id/services/:serviceId", P("operations.edit"), {
    idKind: "booking",
    okStatus: 409,
    body: () => ({ expectedVersion: 99, notes: "Matrix note" }),
  }),
  route("POST", "/bookings/:id/services/:serviceId/status", P("operations.edit"), {
    idKind: "booking",
    okStatus: 409,
    body: () => ({ expectedVersion: 99, status: "REQUESTED" }),
  }),

  // ---- FIN-001-BE: customer payments (D-079). Every route also needs sensitive.customer_payments (the owner
  // holds it implicitly, as every sensitive key). The sample payment is RECEIVED.
  route("GET", "/bookings/:id/payments", P("finance.view"), { idKind: "booking" }),
  route("POST", "/bookings/:id/payments", P("finance.create"), {
    idKind: "booking",
    body: () => ({
      idempotencyKey: randomUUID(),
      amountPaise: "100",
      method: "CASH",
      status: "RECEIVED",
      paidOn: "2026-12-01",
    }),
  }),
  route("POST", "/payments/:id/confirm", P("finance.create"), {
    idKind: "payment",
    body: () => ({ receivedOn: "2026-12-01" }),
  }),
  route("POST", "/payments/:id/fail", P("finance.create"), {
    idKind: "payment",
    body: () => ({ reason }),
  }),
  route("POST", "/payments/:id/refunds", P("finance.approve"), {
    idKind: "payment",
    body: () => ({
      kind: "REFUND",
      idempotencyKey: randomUUID(),
      amountPaise: "100",
      method: "CASH",
      returnedOn: "2026-12-01",
      reason,
    }),
  }),
  route("GET", "/payments/:id/receipt", P("finance.view"), { idKind: "payment" }),

  // ---- FIN-007-BE: TCS on overseas-package receipts (D-096). The preview needs finance.create and the sensitive
  // key; it stores nothing, so the sample preview is a read of the sample booking.
  route("GET", "/bookings/:id/payments/tcs-preview", P("finance.create"), {
    idKind: "booking",
    query: () => "?amountPaise=100&receivedOn=2026-12-01",
  }),

  // ---- FIN-006-BE: cancellation settlement (D-094). Also needs sensitive.customer_payments. The sample booking is
  // not CANCELLED, so a privileged call answers 422 booking_not_cancelled and no sample record changes.
  route("POST", "/bookings/:id/cancellation-settlement", P("finance.approve"), {
    idKind: "booking",
    okStatus: 422,
    body: () => ({ chargePaise: "0", reason, expectedRevision: 0 }),
  }),

  // ---- FIN-002-BE: instalment schedules (D-080). Every route also needs sensitive.customer_payments. The sample
  // PUT names a revision that never matches (409 VERSION_CONFLICT), so the sample booking never changes.
  route("GET", "/bookings/:id/schedule", P("finance.view"), { idKind: "booking" }),
  route("PUT", "/bookings/:id/schedule", P("finance.edit"), {
    idKind: "booking",
    okStatus: 409,
    body: () => ({
      expectedRevision: 99,
      reason,
      instalments: [{ label: "Matrix", dueDate: "2026-12-01", amountPaise: "100" }],
    }),
  }),
  route("GET", "/finance/instalments/due", P("finance.view")),

  // ---- FIN-004-BE: draft invoices and credit notes (D-092). Every route also needs sensitive.customer_payments (the
  // owner holds it implicitly). The sample invoice has 90 paise outstanding; its booking is not confirmed, so an
  // issue is refused (422) and a credit above the balance is refused (422): no sample record changes.
  route("GET", "/invoices", P("finance.view")),
  route("GET", "/invoices/:id", P("finance.view"), { idKind: "invoice" }),
  route("GET", "/invoices/:id/pdf", P("finance.view"), { idKind: "invoice" }),
  route("POST", "/bookings/:id/invoices", P("finance.create"), {
    idKind: "booking",
    okStatus: 422,
    body: () => ({ idempotencyKey: randomUUID() }),
  }),
  route("POST", "/invoices/:id/credit-notes", P("finance.approve"), {
    idKind: "invoice",
    okStatus: 422,
    body: () => ({ idempotencyKey: randomUUID(), kind: "PARTIAL", amountPaise: "1000", reason }),
  }),
  route("GET", "/credit-notes/:id/pdf", P("finance.view"), { idKind: "creditNote" }),
  route("PUT", "/gst-registrations/:id/address", P("gst.edit"), {
    idKind: "gstRegistration",
    body: () => ({
      address: { line1: "Matrix road", city: "Panaji", pincode: "403001" },
      reason,
    }),
  }),

  // ---- FIN-008-BE: supplier bills and payments (D-091). Every route also needs sensitive.supplier_payments (the
  // owner holds it implicitly). The sample bill is INR with one unreversed payment, so its cancel is refused.
  route("GET", "/supplier-bills", P("finance.view")),
  route("POST", "/supplier-bills", P("finance.create"), {
    body: (r) => ({
      supplierId: r.hotelSupplier,
      billNo: randomUUID(),
      billDate: "2026-01-15",
      currency: "INR",
      amountMinor: "100",
      gstMinor: "0",
      itcEligible: false,
    }),
  }),
  route("GET", "/supplier-bills/:id", P("finance.view"), { idKind: "supplierBill" }),
  route("POST", "/supplier-bills/:id/cancel", P("finance.edit"), {
    idKind: "supplierBill",
    okStatus: 422,
    body: () => ({ reason }),
  }),
  route("POST", "/supplier-bills/:id/payments", P("finance.create"), {
    idKind: "supplierBill",
    body: () => ({
      idempotencyKey: randomUUID(),
      amountMinor: "100",
      tdsMinor: "0",
      paidOn: "2026-01-15",
      method: "BANK_TRANSFER",
      reference: "UTR-MATRIX",
    }),
  }),
  route("POST", "/supplier-payments/:id/reverse", P("finance.approve"), {
    idKind: "supplierPayment",
    body: () => ({ reason }),
  }),

  // ---- FIN-005-BE: accountant exports (D-093). Every route carries finance.export and the register's sensitive key
  // (sales and receipts: sensitive.customer_payments; purchases and supplier payments: sensitive.supplier_payments).
  // The sample range is a past month; the owner reads it (an empty CSV on the sample organisation).
  route("GET", "/finance/exports/sales-register", P("finance.export"), {
    query: () => "?from=2026-06-01&to=2026-06-30",
  }),
  route("GET", "/finance/exports/receipts-register", P("finance.export"), {
    query: () => "?from=2026-06-01&to=2026-06-30",
  }),
  route("GET", "/finance/exports/purchase-register", P("finance.export"), {
    query: () => "?from=2026-06-01&to=2026-06-30",
  }),
  route("GET", "/finance/exports/supplier-payments-register", P("finance.export"), {
    query: () => "?from=2026-06-01&to=2026-06-30",
  }),
  route("GET", "/finance/exports/tcs-register", P("finance.export"), {
    query: () => "?from=2026-06-01&to=2026-06-30",
  }),

  // ---- FIN-003-BE: payment reminder settings (D-082). The sample PUT names a version that never matches
  // (409 VERSION_CONFLICT), so the sample organisation's settings never change.
  route("GET", "/settings/payment-reminders", P("settings.view")),
  route("PUT", "/settings/payment-reminders", P("settings.edit"), {
    okStatus: 409,
    body: () => ({ expectedVersion: 99, daysBefore: 3, daysAfter: 1 }),
  }),

  // ---- ORC-005: tax rules, exchange rates, GST registrations, financial settings, pricing ----
  route("GET", "/tax-rules", P("gst.view")),
  route("POST", "/tax-rules", P("gst.edit"), { body: () => sampleTaxRule() }),
  route("GET", "/tax-rules/:id", P("gst.view"), { idKind: "taxRule" }),
  route("PATCH", "/tax-rules/:id", P("gst.edit"), {
    idKind: "taxRule",
    body: () => sampleTaxRule(),
  }),
  route("POST", "/tax-rules/:id/submit", P("gst.edit"), {
    idKind: "taxRule",
    body: () => ({ reason }),
  }),
  route("POST", "/tax-rules/:id/approve", OWNER, {
    idKind: "taxRule",
    body: () => ({
      caName: "Matrix CA",
      caMembershipNumber: "000000",
      caApprovalDate: "2026-12-01",
      caApprovalReference: "Matrix reference",
    }),
  }),
  route("POST", "/tax-rules/:id/retire", OWNER, { idKind: "taxRule", body: () => ({ reason }) }),
  route("GET", "/exchange-rates", P("finance.view")),
  route("POST", "/exchange-rates", P("finance.create"), {
    body: () => ({ currency: "THB", rateToInr: "2.45", rateDate: "2026-12-01", source: "MANUAL" }),
  }),
  route("GET", "/gst-registrations", P("gst.view")),
  route("POST", "/gst-registrations", P("gst.edit"), {
    body: () => ({
      gstin: null,
      stateCode: "07",
      registrationType: "UNREGISTERED",
      effectiveFrom: "2026-01-01",
      isDefault: false,
      reason,
    }),
  }),
  route("POST", "/gst-registrations/:id/end", P("gst.edit"), {
    idKind: "gstRegistration",
    body: () => ({ effectiveTo: "2027-12-31", reason }),
  }),
  route("GET", "/financial-settings", P("settings.view")),
  route("PUT", "/financial-settings", P("settings.edit"), {
    body: () => ({
      defaultSupplyModel: null,
      fxBufferBps: 0,
      taxPresentation: "SEPARATE_TAX_LINES",
      allowForeignQuoteCurrency: false,
      tcsEnabled: true,
      invoiceRoundOff: "NONE",
      forbidSelfApproval: true,
      expectedVersion: 0,
      reason,
    }),
  }),
  route("POST", "/pricing/preview", P("quotations.create"), {
    body: () => ({
      quoteDate: "2026-12-06",
      supplyModel: "TOUR_PACKAGE_NO_ITC",
      lines: [
        {
          id: "l1",
          category: "HOTEL",
          quantity: 1,
          unitCost: { currency: "INR", amountMinor: "100000" },
          markup: { kind: "bps", bps: 1000 },
        },
      ],
    }),
  }),
  // ---- SUP-4-BE: managed destination list and picker (D-087). Organisation reference data: no record
  // scope. The picker is enquiries.view; management settings.view / settings.edit. The sample bodies are
  // valid, so denials are reached through the guard, and the isolation suite reaches the service.
  route("GET", "/destinations/options", P("enquiries.view"), { query: () => "?q=goa&limit=5" }),
  route("GET", "/destinations", P("settings.view"), { query: () => "?type=STATE" }),
  route("GET", "/destinations/:id", P("settings.view"), { idKind: "destination" }),
  route("POST", "/destinations", P("settings.edit"), {
    body: () => ({ type: "COUNTRY", name: "Matrix country", countryCode: "XM", aliases: [] }),
  }),
  route("PATCH", "/destinations/:id", P("settings.edit"), {
    idKind: "destination",
    body: () => ({ expectedVersion: 1, name: "Matrix place edit" }),
  }),
  route("POST", "/destinations/:id/archive", P("settings.edit"), {
    idKind: "destination",
    body: () => ({ expectedVersion: 1, reason }),
  }),
  route("POST", "/destinations/:id/restore", P("settings.edit"), {
    idKind: "destination",
    body: () => ({ expectedVersion: 1, reason }),
  }),
  // ---- ENG-3-BE: itinerary templates (D-089). Organisation-wide reads for itineraries.view; a change needs
  // the creator or the key at scope all (the owner has every key at scope all), so the guard is the key.
  route("GET", "/itinerary-templates", P("itineraries.view"), {
    query: () => "?q=matrix&pageSize=5",
  }),
  route("GET", "/itinerary-templates/:id", P("itineraries.view"), { idKind: "itineraryTemplate" }),
  route("POST", "/itinerary-templates", P("itineraries.create"), {
    body: (r) => ({
      name: `Matrix template ${Math.random().toString(36).slice(2, 10)}`,
      tags: [],
      sourceItineraryId: r.itinerary,
    }),
  }),
  route("PATCH", "/itinerary-templates/:id", P("itineraries.edit"), {
    idKind: "itineraryTemplate",
    body: () => ({ expectedVersion: 1, description: "Matrix template edit" }),
  }),
  route("PUT", "/itinerary-templates/:id/days", P("itineraries.edit"), {
    idKind: "itineraryTemplate",
    body: () => ({ expectedVersion: 1, days: [] }),
  }),
  route("POST", "/itinerary-templates/:id/archive", P("itineraries.delete"), {
    idKind: "itineraryTemplate",
    body: () => ({ expectedVersion: 1, reason }),
  }),
  route("POST", "/itinerary-templates/:id/restore", P("itineraries.delete"), {
    idKind: "itineraryTemplate",
    body: () => ({ expectedVersion: 1, reason }),
  }),
];

export const routeKey = (r: { method: string; path: string }): string => `${r.method} ${r.path}`;

export const isUnsafe = (r: RouteSpec): boolean => r.method !== "GET";

/** Builds the concrete URL (with `/api/v1` prefix) for a route, an `:id` value and sample refs. */
export function urlFor(r: RouteSpec, refs: SampleRefs, id?: string): string {
  if (r.idKind && id === undefined) throw new Error(`${routeKey(r)} needs an id`);
  const path =
    id === undefined
      ? r.path
      : r.path
          .replace(":id", encodeURIComponent(id))
          .replace(":serviceId", encodeURIComponent(refs.bookingService))
          .replace(":versionNo", "1");
  return `/api/v1${path}${r.query ? r.query(refs) : ""}`;
}

export function verb(r: RouteSpec): "get" | "post" | "put" | "patch" | "delete" {
  return r.method.toLowerCase() as "get" | "post" | "put" | "patch" | "delete";
}
