// @ghar/contracts: shared Zod schemas, the permission registry and API types.
// Owned by the orchestrator (D-004). Frontend and backend import from here; they do not edit it.
// Specs: docs/API_CONTRACTS.md, docs/RBAC_PERMISSION_MATRIX.md, docs/EMPLOYEE_ACCESS_AND_DATA_ISOLATION.md

export const CONTRACTS_VERSION = "0.31.0" as const;

export * from "./permissions.js";
export * from "./money.js";
export * from "./common.js";
export * from "./access.js";
export * from "./me.js";
export * from "./routes.js";
export * from "./auth.js";
export * from "./admin.js";
export * from "./pricing.js";
export * from "./dashboard.js";
export * from "./customers.js";
export * from "./timeline.js";
export * from "./crm.js";
export * from "./enquiries.js";
export * from "./suppliers.js";
export * from "./catalog.js";
export * from "./hotel-rates.js";
export * from "./transport-rates.js";
export * from "./destinations.js";
export * from "./itinerary-templates.js";
export * from "./booking-services.js";
export * from "./supplier-bills.js";
export * from "./invoices.js";
export * from "./finance-exports.js";
export * from "./cancellations.js";
export * from "./payment-status.js";
export * from "./tcs.js";
export * from "./reports.js";
export * from "./business-summary.js";
export * from "./itineraries.js";
export * from "./quotations.js";
export * from "./bookings.js";
export * from "./payments.js";
export * from "./schedules.js";
export * from "./tasks.js";
export * from "./reminders.js";
export * from "./crm-management.js";
export * from "./csv.js";
