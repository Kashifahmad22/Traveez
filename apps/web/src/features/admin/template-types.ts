import type { AdminApi } from "./api/admin-api";

/** One permission template as the API returns it (contract: permissionTemplateDetailSchema). */
export type PermissionTemplate = Awaited<ReturnType<AdminApi["getTemplate"]>>;
