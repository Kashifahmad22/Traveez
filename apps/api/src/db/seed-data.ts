/**
 * Seed data: default departments and permission templates (docs/RBAC_PERMISSION_MATRIX.md
 * "Default templates"). Templates are PRESETS. The seed never modifies templates or departments
 * that already exist, so admin edits survive re-runs.
 * Where the matrix leaves a value to the owner ("margins?", "10%?"), the safe default is used:
 * no sensitive key and 0% discount without approval.
 */
import type { PermissionGrant, SensitivePermission } from "@ghar/contracts";

export const DEFAULT_DEPARTMENTS = [
  { code: "SALES", name: "Sales" },
  { code: "HOTELS", name: "Hotel Management" },
  { code: "TRANSPORT", name: "Transportation Management" },
  { code: "OPS", name: "Operations" },
  { code: "ACCOUNTS", name: "Accounts" },
  { code: "ADMIN", name: "Administration" },
] as const;

type Scope = PermissionGrant["scope"];
/** Compact builder: g("crm", ["view","create","edit"], "assigned"). */
function g(
  module: PermissionGrant["module"],
  actions: PermissionGrant["action"][],
  scope: Scope,
): PermissionGrant[] {
  return actions.map((action) => ({ module, action, scope }));
}

export interface TemplateSeed {
  name: string;
  description: string;
  grants: PermissionGrant[];
  sensitive: SensitivePermission[];
  maxDiscountBps: number;
}

export const DEFAULT_TEMPLATES: TemplateSeed[] = [
  {
    name: "Sales Executive",
    description:
      "Own/assigned customers, enquiries, itineraries and quotations at selling price only.",
    grants: [
      ...g("dashboard", ["view"], "own"),
      ...g("crm", ["view", "create", "edit"], "assigned"),
      ...g("customers", ["view", "create", "edit"], "assigned"),
      ...g("enquiries", ["view", "create", "edit"], "assigned"),
      ...g("followups", ["view", "create", "edit"], "own"),
      ...g("itineraries", ["view", "create", "edit"], "assigned"),
      ...g("quotations", ["view", "create", "edit"], "assigned"),
      ...g("bookings", ["view"], "assigned"),
      ...g("reports", ["view"], "own"),
    ],
    sensitive: [],
    maxDiscountBps: 0,
  },
  {
    name: "Sales Manager",
    description: "Department-wide sales work, assignment and quotation approval.",
    grants: [
      ...g("dashboard", ["view"], "department"),
      ...g("crm", ["view", "create", "edit", "export"], "department"),
      ...g("customers", ["view", "create", "edit", "assign", "export"], "department"),
      ...g("enquiries", ["view", "create", "edit", "assign", "export"], "department"),
      ...g("followups", ["view", "create", "edit", "assign"], "department"),
      ...g("itineraries", ["view", "create", "edit", "assign"], "department"),
      ...g("quotations", ["view", "create", "edit", "approve", "assign", "export"], "department"),
      ...g("bookings", ["view", "create", "assign"], "department"),
      ...g("operations", ["view"], "department"),
      ...g("employees", ["view"], "department"),
      ...g("reports", ["view", "export"], "department"),
    ],
    sensitive: [],
    maxDiscountBps: 0,
  },
  {
    name: "Hotel Manager",
    description: "Assigned hotels, rooms and seasonal rates. No transport, no accounts.",
    grants: [
      ...g("dashboard", ["view"], "own"),
      ...g("followups", ["view", "create", "edit"], "own"),
      ...g("hotels", ["view", "create", "edit", "delete", "assign"], "assigned"),
      ...g("bookings", ["view"], "assigned"),
      ...g("operations", ["view", "edit"], "assigned"),
      ...g("reports", ["view"], "own"),
    ],
    sensitive: ["sensitive.hotel_rates"],
    maxDiscountBps: 0,
  },
  {
    name: "Transport Manager",
    description: "Assigned transport vendors, vehicles and rates. No hotels, no accounts.",
    grants: [
      ...g("dashboard", ["view"], "own"),
      ...g("followups", ["view", "create", "edit"], "own"),
      ...g("transport", ["view", "create", "edit", "delete", "assign"], "assigned"),
      ...g("bookings", ["view"], "assigned"),
      ...g("operations", ["view", "edit"], "assigned"),
      ...g("reports", ["view"], "own"),
    ],
    sensitive: ["sensitive.transport_costs"],
    maxDiscountBps: 0,
  },
  {
    name: "Operations",
    description: "Booking services and supplier confirmations; sees suppliers but not rates.",
    grants: [
      ...g("dashboard", ["view"], "assigned"),
      ...g("crm", ["view"], "assigned"),
      ...g("customers", ["view"], "assigned"),
      ...g("enquiries", ["view"], "assigned"),
      ...g("followups", ["view", "create", "edit"], "own"),
      ...g("hotels", ["view"], "all"),
      ...g("transport", ["view"], "all"),
      ...g("suppliers", ["view"], "all"),
      ...g("itineraries", ["view"], "assigned"),
      ...g("quotations", ["view"], "assigned"),
      ...g("bookings", ["view", "create", "edit", "assign"], "assigned"),
      ...g("operations", ["view", "create", "edit", "assign"], "department"),
      ...g("reports", ["view"], "own"),
    ],
    sensitive: [],
    maxDiscountBps: 0,
  },
  {
    name: "Accounts",
    description: "Payments, invoices, GST and financial reports; all sensitive financial data.",
    grants: [
      ...g("dashboard", ["view"], "all"),
      ...g("customers", ["view"], "all"),
      ...g("followups", ["view", "create", "edit"], "own"),
      ...g("suppliers", ["view"], "all"),
      ...g("quotations", ["view"], "all"),
      ...g("bookings", ["view", "approve", "export"], "all"),
      ...g("finance", ["view", "create", "edit", "approve", "export"], "all"),
      ...g("gst", ["view", "export"], "all"),
      ...g("reports", ["view", "export"], "all"),
    ],
    sensitive: [
      "sensitive.supplier_costs",
      "sensitive.hotel_rates",
      "sensitive.transport_costs",
      "sensitive.margins",
      "sensitive.profit",
      "sensitive.financial_reports",
      "sensitive.customer_payments",
      "sensitive.supplier_payments",
    ],
    maxDiscountBps: 0,
  },
];
