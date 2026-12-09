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
      ...g("bookings", ["create"], "own"),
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

/**
 * ORC-005 tax-rule seeds from docs/FINANCIAL_AND_GST_RULES.md §3. EVERY rule is seeded
 * PENDING_CA: none is approved and none may be until Ghar Beyond's CA reviews it and the owner
 * records that approval. Quotation figures stay "estimates" until then. Not seeded on purpose (CA
 * questions): air ticketing for international fares, standalone activities/other services,
 * outbound place of supply, the pre-April-2026 TCS regime with thresholds.
 */
export interface TaxRuleSeed {
  code: string;
  name: string;
  taxType: "GST" | "TCS";
  side: "CUSTOMER" | "SUPPLIER";
  supplyModels: (
    | "TOUR_PACKAGE_NO_ITC"
    | "TOUR_PACKAGE_WITH_ITC"
    | "PURE_AGENT"
    | "AIR_TICKETING"
    | "STANDALONE_SERVICES"
  )[];
  categories: ("HOTEL" | "TRANSPORT" | "ACTIVITY" | "FLIGHT" | "SERVICE_FEE" | "OTHER")[];
  sac: string | null;
  rateBps: number;
  itcPolicy: "NONE" | "FULL";
  valuationMethod: "FULL_VALUE" | "TARIFF_SLAB" | "DEEMED_VALUE" | "OUT_OF_SCOPE";
  posMethod: "RECIPIENT_LOCATION" | "PROPERTY_LOCATION" | null;
  conditions: Record<string, unknown>;
  effectiveFrom: string;
}

const HOTEL_SLABS = {
  tariffSlabs: [
    { upToPaise: "100000", rateBps: 0 },
    { upToPaise: "750000", rateBps: 500 },
    { upToPaise: null, rateBps: 1800 },
  ],
};
const PACKAGE_PARTS = ["HOTEL", "TRANSPORT", "ACTIVITY", "SERVICE_FEE", "OTHER"] as const;
const GST_2_0 = "2025-09-22";

export const DEFAULT_TAX_RULES: TaxRuleSeed[] = [
  {
    code: "GST_TOUR_PKG_5",
    name: "Tour package, 5% without ITC (model A)",
    taxType: "GST",
    side: "CUSTOMER",
    supplyModels: ["TOUR_PACKAGE_NO_ITC"],
    categories: [...PACKAGE_PARTS],
    sac: "998552",
    rateBps: 500,
    itcPolicy: "NONE",
    valuationMethod: "FULL_VALUE",
    posMethod: "RECIPIENT_LOCATION",
    conditions: {},
    effectiveFrom: GST_2_0,
  },
  {
    code: "GST_TOUR_PKG_18",
    name: "Tour package, 18% with ITC (model B)",
    taxType: "GST",
    side: "CUSTOMER",
    supplyModels: ["TOUR_PACKAGE_WITH_ITC"],
    categories: [...PACKAGE_PARTS],
    sac: "998552",
    rateBps: 1800,
    itcPolicy: "FULL",
    valuationMethod: "FULL_VALUE",
    posMethod: "RECIPIENT_LOCATION",
    conditions: {},
    effectiveFrom: GST_2_0,
  },
  {
    code: "GST_AGENT_FEE_18",
    name: "Agency service fee / commission",
    taxType: "GST",
    side: "CUSTOMER",
    supplyModels: ["PURE_AGENT", "AIR_TICKETING", "STANDALONE_SERVICES"],
    categories: ["SERVICE_FEE"],
    sac: "998555",
    rateBps: 1800,
    itcPolicy: "FULL",
    valuationMethod: "FULL_VALUE",
    posMethod: "RECIPIENT_LOCATION",
    conditions: {},
    effectiveFrom: GST_2_0,
  },
  {
    code: "PURE_AGENT_REIMBURSEMENT",
    name: "Pure-agent costs billed at actual (Rule 33)",
    taxType: "GST",
    side: "CUSTOMER",
    supplyModels: ["PURE_AGENT"],
    categories: ["HOTEL", "TRANSPORT", "ACTIVITY", "FLIGHT", "OTHER"],
    sac: null,
    rateBps: 0,
    itcPolicy: "NONE",
    valuationMethod: "OUT_OF_SCOPE",
    posMethod: null,
    conditions: {},
    effectiveFrom: GST_2_0,
  },
  {
    code: "GST_HOTEL_ROOM",
    name: "Hotel accommodation by tariff slab",
    taxType: "GST",
    side: "CUSTOMER",
    supplyModels: ["STANDALONE_SERVICES"],
    categories: ["HOTEL"],
    sac: "996311",
    rateBps: 0,
    itcPolicy: "NONE",
    valuationMethod: "TARIFF_SLAB",
    posMethod: "PROPERTY_LOCATION",
    conditions: HOTEL_SLABS,
    effectiveFrom: GST_2_0,
  },
  {
    code: "GST_CAB_5",
    name: "Passenger transport / rent-a-cab, 5%",
    taxType: "GST",
    side: "CUSTOMER",
    supplyModels: ["STANDALONE_SERVICES"],
    categories: ["TRANSPORT"],
    sac: "996601",
    rateBps: 500,
    itcPolicy: "NONE",
    valuationMethod: "FULL_VALUE",
    posMethod: "RECIPIENT_LOCATION",
    conditions: {},
    effectiveFrom: GST_2_0,
  },
  {
    code: "GST_AIR_RULE32_DOM",
    name: "Air ticket agent, domestic, Rule 32(3) deemed value",
    taxType: "GST",
    side: "CUSTOMER",
    supplyModels: ["AIR_TICKETING"],
    categories: ["FLIGHT"],
    sac: "998555",
    rateBps: 1800,
    itcPolicy: "FULL",
    valuationMethod: "DEEMED_VALUE",
    posMethod: "RECIPIENT_LOCATION",
    conditions: { deemedValueBps: 500 },
    effectiveFrom: GST_2_0,
  },
  {
    code: "SUP_HOTEL_ROOM",
    name: "GST charged by hotels (tariff slab)",
    taxType: "GST",
    side: "SUPPLIER",
    supplyModels: [],
    categories: [],
    sac: "996311",
    rateBps: 0,
    itcPolicy: "NONE",
    valuationMethod: "TARIFF_SLAB",
    posMethod: null,
    conditions: HOTEL_SLABS,
    effectiveFrom: GST_2_0,
  },
  {
    code: "SUP_CAB_5",
    name: "GST charged by transporters at 5% (no ITC)",
    taxType: "GST",
    side: "SUPPLIER",
    supplyModels: [],
    categories: [],
    sac: "996601",
    rateBps: 500,
    itcPolicy: "NONE",
    valuationMethod: "FULL_VALUE",
    posMethod: null,
    conditions: {},
    effectiveFrom: GST_2_0,
  },
  {
    code: "SUP_CAB_18",
    name: "GST charged by transporters at 18% (with ITC)",
    taxType: "GST",
    side: "SUPPLIER",
    supplyModels: [],
    categories: [],
    sac: "996601",
    rateBps: 1800,
    itcPolicy: "FULL",
    valuationMethod: "FULL_VALUE",
    posMethod: null,
    conditions: {},
    effectiveFrom: GST_2_0,
  },
  {
    code: "SUP_TOUR_OP_5",
    name: "GST charged by another tour operator at 5%",
    taxType: "GST",
    side: "SUPPLIER",
    supplyModels: [],
    categories: [],
    sac: "998552",
    rateBps: 500,
    itcPolicy: "FULL",
    valuationMethod: "FULL_VALUE",
    posMethod: null,
    conditions: {},
    effectiveFrom: GST_2_0,
  },
  {
    code: "TCS_OVERSEAS_PKG",
    name: "TCS on overseas tour packages (s.394, Income-tax Act 2025)",
    taxType: "TCS",
    side: "CUSTOMER",
    supplyModels: [],
    categories: [],
    sac: null,
    rateBps: 200,
    itcPolicy: "NONE",
    valuationMethod: "FULL_VALUE",
    posMethod: null,
    conditions: { appliesTo: "OVERSEAS_TOUR_PACKAGE" },
    effectiveFrom: "2026-04-01",
  },
];
