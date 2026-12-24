import type { RouteObject } from "react-router";
import { EmployeePerformancePage } from "./employee-performance-page";
import { PerformanceListPage } from "./performance-list-page";
import { PERFORMANCE_PATH } from "./paths";

/**
 * ANL-001 screens keyed by the nav item path (/reports/performance, reports.view). The nav gate wraps both
 * routes; every request is still checked by the API.
 */
export const REPORT_FEATURE_ROUTES: Readonly<Record<string, RouteObject[]>> = {
  [PERFORMANCE_PATH]: [
    { index: true, element: <PerformanceListPage /> },
    { path: ":employeeId", element: <EmployeePerformancePage /> },
  ],
};
