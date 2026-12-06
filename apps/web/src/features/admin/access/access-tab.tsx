import { useQuery } from "@tanstack/react-query";
import { type EmployeeDetail, hasPermission, permissionKey } from "@ghar/contracts";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { adminApi } from "../api/admin-api";
import { adminKeys } from "../query-keys";
import { AccessEditor } from "./access-editor";

/**
 * Access tab: loads the saved access and the template list, then renders the editor. The owner's
 * access is shown as fixed text; nobody can edit it. Your own access is shown read-only.
 */
export function AccessTab({ employee }: { employee: EmployeeDetail }) {
  const user = useAuthenticatedUser();
  const access = useQuery({
    queryKey: adminKeys.access(employee.id),
    queryFn: ({ signal }) => adminApi.getAccess(employee.id, signal),
  });
  const templates = useQuery({
    queryKey: adminKeys.templates,
    queryFn: ({ signal }) => adminApi.listTemplates(signal),
  });

  if (access.isPending) return <LoadingState label="Loading access" />;
  // Only when nothing was ever loaded. A failed background refetch keeps the editor mounted (with any
  // unsaved edits) on the last loaded access; conflict recovery reports its own errors.
  if (access.data === undefined) {
    return <ApiErrorView error={access.error} onRetry={() => void access.refetch()} />;
  }
  const config = access.data;

  if (config.isOwner) {
    return (
      <p role="status" className="text-sm text-foreground">
        The owner has full access. It cannot be changed.
      </p>
    );
  }

  const isSelf = config.employeeId === user.employeeId;
  const canEdit = hasPermission(user, permissionKey("employees", "edit"));
  const template = config.templateAppliedId
    ? templates.data?.find((candidate) => candidate.id === config.templateAppliedId)
    : undefined;
  const readOnlyMessage = isSelf
    ? "You cannot change your own access."
    : canEdit
      ? undefined
      : "You can view this access but not change it.";

  return (
    <AccessEditor
      key={config.employeeId}
      config={config}
      employeeName={employee.name}
      canEdit={canEdit && !isSelf}
      readOnlyMessage={readOnlyMessage}
      templateName={template?.name}
    />
  );
}
