import {
  permissionKey,
  type PermissionKey,
  type Scope,
  type SensitivePermission,
} from "@ghar/contracts";

/**
 * A nav item's gate. The same gate hides the item and guards its route (RequirePermission), so the
 * two can never drift apart. Keys come from the contracts registry; never type them as strings.
 */
export type NavGate =
  | {
      key: PermissionKey;
      /** Extra boolean sensitive permission that must also be held (e.g. financial reports). */
      sensitive?: SensitivePermission;
      /** At least one of these sensitive permissions must be held (e.g. accountant exports). */
      anySensitive?: readonly SensitivePermission[];
      /** The key must be held at least at this scope (e.g. business summary: department or all). */
      minScope?: Scope;
      ownerOnly?: never;
    }
  | {
      /**
       * Screens the API restricts to the organisation owner (D-046: audit log, access review).
       * There is no permission key for these; `isOwner` from /me mirrors the API's @OwnerOnly().
       */
      ownerOnly: true;
      key?: never;
      sensitive?: never;
      anySensitive?: never;
    };

export interface NavItem {
  /** Route path. Each item renders a placeholder page in FE-001. */
  to: string;
  label: string;
  requires: NavGate;
}

export interface NavGroup {
  id: string;
  label: string;
  items: readonly NavItem[];
}

/**
 * Sidebar groups from docs/UI_UX_SPECIFICATION.md. Home is not listed here: it is open to every
 * signed-in user. Activities has no screen key in the spec yet, so it is not listed.
 */
export const NAV_GROUPS: readonly NavGroup[] = [
  {
    id: "sales",
    label: "Sales",
    items: [
      {
        to: "/sales/enquiries",
        label: "Enquiries",
        requires: { key: permissionKey("enquiries", "view") },
      },
      {
        to: "/sales/follow-ups",
        label: "Follow-ups",
        requires: { key: permissionKey("followups", "view") },
      },
      {
        to: "/sales/customers",
        label: "Customers",
        requires: { key: permissionKey("customers", "view") },
      },
      {
        to: "/sales/access-requests",
        label: "Access requests",
        requires: { key: permissionKey("customers", "assign") },
      },
      {
        to: "/sales/my-access-requests",
        label: "My access requests",
        requires: { key: permissionKey("customers", "create") },
      },
    ],
  },
  {
    id: "trips",
    label: "Trips",
    items: [
      {
        to: "/trips/itineraries",
        label: "Itineraries",
        requires: { key: permissionKey("itineraries", "view") },
      },
      {
        to: "/trips/itinerary-templates",
        label: "Itinerary templates",
        requires: { key: permissionKey("itineraries", "view") },
      },
      {
        to: "/trips/quotations",
        label: "Quotations",
        requires: { key: permissionKey("quotations", "view") },
      },
      {
        to: "/trips/approvals",
        label: "Approvals",
        requires: { key: permissionKey("quotations", "approve") },
      },
      {
        to: "/trips/bookings",
        label: "Bookings",
        requires: { key: permissionKey("bookings", "view") },
      },
      {
        to: "/trips/catalog-selection",
        label: "Hotel & vehicle picker",
        requires: { key: permissionKey("itineraries", "create") },
      },
    ],
  },
  {
    id: "catalog",
    label: "Catalog",
    items: [
      {
        to: "/catalog/hotels",
        label: "Hotel suppliers",
        requires: { key: permissionKey("hotels", "view") },
      },
      {
        to: "/catalog/hotel-properties",
        label: "Hotel properties",
        requires: { key: permissionKey("hotels", "view") },
      },
      {
        to: "/catalog/transport",
        label: "Transport vendors",
        requires: { key: permissionKey("transport", "view") },
      },
      {
        to: "/catalog/vehicles",
        label: "Vehicles",
        requires: { key: permissionKey("transport", "view") },
      },
      {
        to: "/catalog/suppliers",
        label: "Suppliers",
        requires: { key: permissionKey("suppliers", "view") },
      },
    ],
  },
  {
    id: "finance",
    label: "Finance",
    items: [
      {
        to: "/finance",
        label: "Finance",
        requires: { key: permissionKey("finance", "view") },
      },
      {
        to: "/finance/instalments",
        label: "Due & overdue",
        requires: {
          key: permissionKey("finance", "view"),
          sensitive: "sensitive.customer_payments",
        },
      },
      {
        to: "/finance/supplier-bills",
        label: "Supplier bills",
        requires: {
          key: permissionKey("finance", "view"),
          sensitive: "sensitive.supplier_payments",
        },
      },
      {
        to: "/finance/invoices",
        label: "Invoices",
        requires: {
          key: permissionKey("finance", "view"),
          sensitive: "sensitive.customer_payments",
        },
      },
      {
        to: "/finance/exports",
        label: "Exports",
        requires: {
          key: permissionKey("finance", "export"),
          anySensitive: ["sensitive.customer_payments", "sensitive.supplier_payments"],
        },
      },
      {
        to: "/finance/reports",
        label: "Reports",
        requires: {
          key: permissionKey("reports", "view"),
          sensitive: "sensitive.financial_reports",
        },
      },
    ],
  },
  {
    id: "reports",
    label: "Reports",
    items: [
      {
        to: "/reports/performance",
        label: "Team performance",
        requires: { key: permissionKey("reports", "view") },
      },
      {
        to: "/reports/business",
        label: "Business summary",
        requires: { key: permissionKey("reports", "view"), minScope: "department" },
      },
    ],
  },
  {
    id: "team",
    label: "Team",
    items: [
      {
        to: "/team/employees",
        label: "Employees",
        requires: { key: permissionKey("employees", "view") },
      },
      {
        to: "/team/departments",
        label: "Departments",
        requires: { key: permissionKey("employees", "view") },
      },
      {
        to: "/team/templates",
        label: "Permission templates",
        requires: { key: permissionKey("employees", "view") },
      },
      {
        to: "/team/access-review",
        label: "Access review",
        requires: { ownerOnly: true },
      },
      {
        to: "/team/audit",
        label: "Audit log",
        requires: { ownerOnly: true },
      },
    ],
  },
  {
    id: "settings",
    label: "Settings",
    items: [
      {
        to: "/settings/organisation",
        label: "Organisation",
        requires: { key: permissionKey("settings", "view") },
      },
      {
        to: "/settings/tax",
        label: "Tax",
        requires: { key: permissionKey("gst", "view") },
      },
      {
        to: "/settings/payment-reminders",
        label: "Payment reminders",
        requires: { key: permissionKey("settings", "view") },
      },
      {
        to: "/settings/destinations",
        label: "Destinations",
        requires: { key: permissionKey("settings", "view") },
      },
    ],
  },
];

/** Every placeholder route, with the same gate as its nav item. */
export function allNavItems(): readonly NavItem[] {
  return NAV_GROUPS.flatMap((group) => group.items);
}
