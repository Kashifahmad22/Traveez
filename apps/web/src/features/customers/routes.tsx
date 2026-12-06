import { permissionKey } from "@ghar/contracts";
import type { RouteObject } from "react-router";
import { RequirePermission } from "@/app/shell/require-permission";
import { AccessRequestQueuePage } from "./access-requests/access-request-queue-page";
import { MyAccessRequestsPage } from "./access-requests/mine-access-requests-page";
import { CustomerDetailPage } from "./detail/customer-detail-page";
import { CreateCustomerPage } from "./forms/create-customer-page";
import { CustomerListPage } from "./list/customer-list-page";

/**
 * CRM-1 screens keyed by nav item path (same shape as the admin routes). Each nav item's gate wraps
 * these routes.
 */
export const CUSTOMER_ROUTES: Readonly<Record<string, RouteObject[]>> = {
  "/sales/customers": [
    { index: true, element: <CustomerListPage /> },
    { path: ":customerId", element: <CustomerDetailPage /> },
  ],
  "/sales/access-requests": [{ index: true, element: <AccessRequestQueuePage /> }],
  "/sales/my-access-requests": [{ index: true, element: <MyAccessRequestsPage /> }],
};

/**
 * Create form, outside the list's gate: the API lets a customers.create holder create a customer, so the
 * customers.view gate of the list must not block it. Registered as a sibling route in the router.
 */
export const CUSTOMER_STANDALONE_ROUTES: readonly RouteObject[] = [
  {
    path: "/sales/customers/new",
    element: (
      <RequirePermission gate={{ key: permissionKey("customers", "create") }}>
        <CreateCustomerPage />
      </RequirePermission>
    ),
  },
];
