import type { RouteObject } from "react-router";
import { EmployeeDetailPage } from "./employees/employee-detail-page";
import { EmployeeListPage } from "./employees/employee-list-page";

/**
 * Admin screens keyed by nav item path. A nav item listed here renders these child routes instead of
 * the placeholder; the nav item's gate still wraps them (see app/router.tsx). Later parts add one entry
 * per screen, for example "/team/departments": [...].
 */
export const ADMIN_ROUTES: Readonly<Record<string, RouteObject[]>> = {
  "/team/employees": [
    { index: true, element: <EmployeeListPage /> },
    { path: ":employeeId", element: <EmployeeDetailPage /> },
  ],
};
