import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  archiveDepartmentRequestSchema,
  type Department,
  idSchema,
  permissionKey,
  scopeFor,
} from "@ghar/contracts";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { NotFoundState } from "@/components/states/not-found-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { adminApi } from "../api/admin-api";
import { ReasonDialog } from "../reason-dialog";
import { adminKeys } from "../query-keys";
import { DepartmentMembers } from "./department-members";
import { EditDepartmentDialog } from "./edit-department-dialog";

/**
 * There is no GET /departments/:id endpoint (documented API gap), so the department is read from
 * GET /departments?includeArchived=true. That endpoint returns the organisation's complete list (not
 * paginated, not scope-filtered), so it is never partial. To avoid a stale list cached by another
 * screen, the list is always refetched when this page mounts and the page waits for that fresh
 * response before deciding: an id that is not in it shows the same not-found state as the API's 404.
 */
export function DepartmentDetailPage() {
  const user = useAuthenticatedUser();
  const { departmentId = "" } = useParams();
  const validId = idSchema.safeParse(departmentId).success;
  const list = useQuery({
    queryKey: adminKeys.departments(true),
    queryFn: ({ signal }) => adminApi.listDepartments(true, signal),
    enabled: validId,
    refetchOnMount: "always",
  });

  if (!validId) return <NotFoundState />;
  if (list.isError) return <ApiErrorView error={list.error} onRetry={() => void list.refetch()} />;
  // Never decide from a list cached by another screen: wait for this page's own successful fetch.
  if (!list.isFetchedAfterMount || !list.data) return <LoadingState label="Loading department" />;
  const department = list.data.find((candidate) => candidate.id === departmentId);
  if (!department) return <NotFoundState />;

  // Cosmetic: the API enforces employees.edit at scope all (D-050).
  const canEditAll = scopeFor(user, permissionKey("employees", "edit")) === "all";

  return (
    <section className="max-w-5xl space-y-8" aria-labelledby="department-heading">
      <Link to="/team/departments" className="text-sm text-accent hover:underline">
        ← Back to departments
      </Link>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 id="department-heading" className="text-2xl font-semibold text-foreground">
            {department.name}
          </h1>
          {department.isSystem ? <Badge tone="info">System</Badge> : null}
          {department.archived ? <Badge tone="warning">Archived</Badge> : null}
        </div>
        <p className="font-mono text-sm text-muted-foreground">{department.code}</p>
        {department.archived ? (
          <p role="note" className="text-sm text-foreground">
            This department is archived. Employees cannot be added to it; existing memberships and
            history stay visible.
          </p>
        ) : null}
      </header>
      {canEditAll ? <DepartmentActions department={department} /> : null}
      <DepartmentMembers key={department.id} departmentId={department.id} />
    </section>
  );
}

/** Rename or recode, and archive. Both need employees.edit at scope all; the API decides. */
function DepartmentActions({ department }: { department: Department }) {
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<"edit" | "archive" | undefined>();
  const [message, setMessage] = useState<string | undefined>();
  const canArchive = !department.isSystem && !department.archived;

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ["admin", "departments"] });
    void queryClient.invalidateQueries({ queryKey: ["admin", "employees"] });
    void queryClient.invalidateQueries({ queryKey: ["admin", "employee"] });
  }

  return (
    <section
      aria-labelledby="department-actions-heading"
      className="space-y-3 border-t border-border pt-6"
    >
      <h2 id="department-actions-heading" className="text-lg font-semibold text-foreground">
        Department settings
      </h2>
      {message ? (
        <p role="status" className="text-sm text-success">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          onClick={() => {
            setMessage(undefined);
            setDialog("edit");
          }}
        >
          Rename or change code
        </Button>
        {canArchive ? (
          <Button
            variant="outline"
            className="border-danger text-danger"
            onClick={() => {
              setMessage(undefined);
              setDialog("archive");
            }}
          >
            Archive department
          </Button>
        ) : null}
      </div>
      {dialog === "edit" ? (
        <EditDepartmentDialog
          department={department}
          onClose={() => setDialog(undefined)}
          onSaved={() => {
            setDialog(undefined);
            setMessage("Department updated.");
            refresh();
          }}
        />
      ) : null}
      <ReasonDialog
        open={dialog === "archive"}
        onClose={() => setDialog(undefined)}
        title="Archive department"
        description={`Archive ${department.name}? It is hidden from the department lists unless you show archived departments.`}
        confirmLabel="Archive department"
        destructive
        reasonSchema={archiveDepartmentRequestSchema.shape.reason}
        onConfirm={async (reason) => {
          await adminApi.archiveDepartment(department.id, { reason });
          setDialog(undefined);
          setMessage("Department archived.");
          refresh();
        }}
      />
    </section>
  );
}
