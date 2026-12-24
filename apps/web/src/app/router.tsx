import { createBrowserRouter, Outlet, type RouteObject } from "react-router";
import { NotFoundState } from "@/components/states/not-found-state";
import { ActivatePage } from "@/features/activation/activate-page";
import { ADMIN_ROUTES } from "@/features/admin/routes";
import { BOOKING_FEATURE_ROUTES } from "@/features/bookings/routes";
import { CATALOG_FEATURE_ROUTES, CATALOG_STANDALONE_ROUTES } from "@/features/catalog/routes";
import { CUSTOMER_ROUTES, CUSTOMER_STANDALONE_ROUTES } from "@/features/customers/routes";
import { ENQUIRY_ROUTES, ENQUIRY_STANDALONE_ROUTES } from "@/features/enquiries/routes";
import { FINANCE_EXPORT_FEATURE_ROUTES } from "@/features/finance-exports/routes";
import { INVOICE_FEATURE_ROUTES } from "@/features/invoices/routes";
import { ITINERARY_FEATURE_ROUTES } from "@/features/itineraries/routes";
import { QUOTATION_FEATURE_ROUTES } from "@/features/quotations/routes";
import { REPORT_FEATURE_ROUTES } from "@/features/reports/routes";
import { SCHEDULE_FEATURE_ROUTES } from "@/features/schedules/routes";
import { SUPPLIER_BILL_FEATURE_ROUTES } from "@/features/supplier-bills/routes";
import { SETTINGS_FEATURE_ROUTES } from "@/features/settings/routes";
import { SUPPLIER_ROUTES, SUPPLIER_STANDALONE_ROUTES } from "@/features/suppliers/routes";
import { TASK_FEATURE_ROUTES } from "@/features/tasks/routes";
import { LoginPage } from "@/features/auth/login-page";
import { TotpEnrollPage } from "@/features/auth/totp-enroll-page";
import { TotpVerifyPage } from "@/features/auth/totp-verify-page";
import { RequirePhase } from "./guards";
import { AppRoot, RootErrorBoundary } from "./app-root";
import { AppShell } from "./shell/app-shell";
import { HomePage } from "./shell/home-page";
import { allNavItems } from "./shell/nav-config";
import { PlaceholderPage } from "./shell/placeholder-page";
import { RequirePermission } from "./shell/require-permission";

/**
 * Route tree. Every route states which auth phases may render it; `RequirePhase` redirects the rest.
 * Placeholder routes are generated from the nav config, so a nav item and its route share one gate.
 */
/** Screens that replace a nav item's placeholder, keyed by the nav item's path. */
const FEATURE_ROUTES: Readonly<Record<string, RouteObject[]>> = {
  ...ADMIN_ROUTES,
  ...CUSTOMER_ROUTES,
  ...ENQUIRY_ROUTES,
  ...SUPPLIER_ROUTES,
  ...CATALOG_FEATURE_ROUTES,
  ...ITINERARY_FEATURE_ROUTES,
  ...INVOICE_FEATURE_ROUTES,
  ...FINANCE_EXPORT_FEATURE_ROUTES,
  ...QUOTATION_FEATURE_ROUTES,
  ...BOOKING_FEATURE_ROUTES,
  ...SCHEDULE_FEATURE_ROUTES,
  ...SUPPLIER_BILL_FEATURE_ROUTES,
  ...TASK_FEATURE_ROUTES,
  ...SETTINGS_FEATURE_ROUTES,
  ...REPORT_FEATURE_ROUTES,
};

export function appRoutes(): RouteObject[] {
  return [
    {
      element: <AppRoot />,
      errorElement: <RootErrorBoundary />,
      children: [
        {
          path: "/login",
          element: (
            <RequirePhase allow={["signedOut"]}>
              <LoginPage />
            </RequirePhase>
          ),
        },
        {
          path: "/login/verify",
          element: (
            <RequirePhase allow={["pendingTotp"]}>
              <TotpVerifyPage />
            </RequirePhase>
          ),
        },
        {
          path: "/login/enroll",
          element: (
            <RequirePhase allow={["pendingEnrollment"]}>
              <TotpEnrollPage />
            </RequirePhase>
          ),
        },
        {
          path: "/activate",
          element: (
            <RequirePhase allow={["signedOut"]}>
              <ActivatePage />
            </RequirePhase>
          ),
        },
        {
          element: (
            <RequirePhase allow={["authenticated"]}>
              <AppShell />
            </RequirePhase>
          ),
          children: [
            { index: true, element: <HomePage /> },
            ...CUSTOMER_STANDALONE_ROUTES,
            ...ENQUIRY_STANDALONE_ROUTES,
            ...SUPPLIER_STANDALONE_ROUTES,
            ...CATALOG_STANDALONE_ROUTES,
            ...allNavItems().map((item) => {
              const featureChildren = FEATURE_ROUTES[item.to];
              return {
                path: item.to,
                element: (
                  <RequirePermission gate={item.requires}>
                    {featureChildren ? <Outlet /> : <PlaceholderPage area={item.label} />}
                  </RequirePermission>
                ),
                ...(featureChildren ? { children: featureChildren } : {}),
              };
            }),
            { path: "*", element: <NotFoundState /> },
          ],
        },
      ],
    },
  ];
}

export function createAppRouter(): ReturnType<typeof createBrowserRouter> {
  return createBrowserRouter(appRoutes());
}
