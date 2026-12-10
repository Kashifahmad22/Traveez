import { hasPermission, permissionKey, type CurrentUser } from "@ghar/contracts";

/**
 * Task permission checks for the UI. Cosmetic only: the API enforces every key and scope. Keys come from the
 * contracts registry (the followups module), never typed as strings.
 */
export interface TaskPermissions {
  view: boolean;
  create: boolean;
  edit: boolean;
  cancel: boolean;
  assign: boolean;
}

export function taskPermissions(user: CurrentUser): TaskPermissions {
  return {
    view: hasPermission(user, permissionKey("followups", "view")),
    create: hasPermission(user, permissionKey("followups", "create")),
    edit: hasPermission(user, permissionKey("followups", "edit")),
    cancel: hasPermission(user, permissionKey("followups", "delete")),
    assign: hasPermission(user, permissionKey("followups", "assign")),
  };
}
