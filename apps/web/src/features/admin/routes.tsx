import type { RouteObject } from "react-router";
import { DepartmentDetailPage } from "./department-screens/department-detail-page";
import { DepartmentsListPage } from "./department-screens/departments-list-page";
import { EmployeeDetailPage } from "./employees/employee-detail-page";
import { EmployeeListPage } from "./employees/employee-list-page";
import { TemplateDetailPage } from "./templates/template-detail-page";
import { TemplateEditorPage } from "./templates/template-editor-page";
import { TemplatesListPage } from "./templates/templates-list-page";

/**
 * Admin screens keyed by nav item path. A nav item listed here renders these child routes instead of
 * the placeholder; the nav item's gate still wraps them (see app/router.tsx).
 */
export const ADMIN_ROUTES: Readonly<Record<string, RouteObject[]>> = {
  "/team/employees": [
    { index: true, element: <EmployeeListPage /> },
    { path: ":employeeId", element: <EmployeeDetailPage /> },
  ],
  "/team/departments": [
    { index: true, element: <DepartmentsListPage /> },
    { path: ":departmentId", element: <DepartmentDetailPage /> },
  ],
  "/team/templates": [
    { index: true, element: <TemplatesListPage /> },
    // "new" is static, so it wins over ":templateId". Non-owners get the 403 state inside the editor.
    { path: "new", element: <TemplateEditorPage /> },
    { path: ":templateId", element: <TemplateDetailPage /> },
    { path: ":templateId/edit", element: <TemplateEditorPage /> },
  ],
};
