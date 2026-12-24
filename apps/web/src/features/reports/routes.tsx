import type { RouteObject } from "react-router";
import { BusinessSummaryPage } from "./business-summary-page";
import { EmployeePerformancePage } from "./employee-performance-page";
import { PerformanceListPage } from "./performance-list-page";
import { BUSINESS_PATH, PERFORMANCE_PATH } from "./paths";

/**
 * ANL-001 and ANL-002 screens keyed by the nav item path (reports.view). The nav gate wraps each route; the
 * business summary also needs department or all scope (nav gate minScope). Every request is checked by the API.
 */
export const REPORT_FEATURE_ROUTES: Readonly<Record<string, RouteObject[]>> = {
  [PERFORMANCE_PATH]: [
    { index: true, element: <PerformanceListPage /> },
    { path: ":employeeId", element: <EmployeePerformancePage /> },
  ],
  [BUSINESS_PATH]: [{ index: true, element: <BusinessSummaryPage /> }],
};
