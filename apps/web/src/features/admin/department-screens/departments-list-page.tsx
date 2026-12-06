import { useQuery } from "@tanstack/react-query";
import { permissionKey, scopeFor } from "@ghar/contracts";
import { useState } from "react";
import { Link } from "react-router";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { adminApi } from "../api/admin-api";
import { adminKeys } from "../query-keys";
import { CreateDepartmentDialog } from "./create-department-dialog";

export function DepartmentsListPage() {
  const user = useAuthenticatedUser();
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();
  // Cosmetic: the API enforces employees.create at scope all (D-050).
  const canCreate = scopeFor(user, permissionKey("employees", "create")) === "all";
  const departments = useQuery({
    queryKey: adminKeys.departments(showArchived),
    queryFn: ({ signal }) => adminApi.listDepartments(showArchived, signal),
  });

  let content;
  if (departments.isPending) {
    content = <LoadingState label="Loading departments" />;
  } else if (departments.isError) {
    content = <ApiErrorView error={departments.error} onRetry={() => void departments.refetch()} />;
  } else if (departments.data.length === 0) {
    content = (
      <p
        role="status"
        className="rounded-md border border-border bg-surface p-6 text-center text-sm text-muted-foreground"
      >
        {showArchived
          ? "No departments yet."
          : "No active departments. Show archived departments to see the rest."}
      </p>
    );
  } else {
    content = (
      <div className="overflow-x-auto rounded-md border border-border bg-surface">
        <table className="w-full min-w-[480px] text-left text-sm">
          <caption className="sr-only">Departments</caption>
          <thead className="bg-muted text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                Name
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Code
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Status
              </th>
            </tr>
          </thead>
          <tbody>
            {departments.data.map((department) => (
              <tr key={department.id} className="border-t border-border">
                <td className="px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/team/departments/${department.id}`}
                      className="font-medium text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      {department.name}
                    </Link>
                    {department.isSystem ? <Badge tone="info">System</Badge> : null}
                  </div>
                </td>
                <td className="px-3 py-2 font-mono text-xs">{department.code}</td>
                <td className="px-3 py-2">
                  {department.archived ? (
                    <Badge tone="warning">Archived</Badge>
                  ) : (
                    <Badge tone="success">Active</Badge>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <section className="max-w-5xl space-y-6" aria-labelledby="departments-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 id="departments-heading" className="text-2xl font-semibold text-foreground">
          Departments
        </h1>
        {canCreate ? (
          <Button
            onClick={() => {
              setNotice(undefined);
              setCreating(true);
            }}
          >
            New department
          </Button>
        ) : null}
      </div>
      <Switch
        label="Show archived"
        description="Archived departments are hidden unless this is on."
        checked={showArchived}
        onCheckedChange={setShowArchived}
      />
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}
      {content}
      {creating ? (
        <CreateDepartmentDialog
          onClose={() => setCreating(false)}
          onCreated={(name) => {
            setCreating(false);
            setNotice(`Department ${name} created.`);
          }}
        />
      ) : null}
    </section>
  );
}
