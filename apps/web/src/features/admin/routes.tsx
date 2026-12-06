import type { RouteObject } from "react-router";
import { AccessReviewIndexPage } from "./access-review/access-review-index-page";
import { AccessReviewPage } from "./access-review/access-review-page";
import { AuditLogPage } from "./audit/audit-log-page";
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
  // Owner-only screens (D-046). The nav gate wraps these; each screen also renders Forbidden for non-owners.
  "/team/audit": [{ index: true, element: <AuditLogPage /> }],
  "/team/access-review": [
    { index: true, element: <AccessReviewIndexPage /> },
    { path: ":employeeId", element: <AccessReviewPage /> },
  ],
};
