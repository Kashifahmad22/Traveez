import type { EmployeeDetail } from "@ghar/contracts";
import { hasPermission, permissionKey } from "@ghar/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { MembershipForm } from "./membership-form";
import { MembershipHistory } from "./membership-history";

/**
 * Employee Departments tab: current primary and additional memberships, the change form (employees.edit,
 * cosmetic here; the API decides) and the membership history the server recorded.
 */
export function MembershipsTab({ employee }: { employee: EmployeeDetail }) {
  const user = useAuthenticatedUser();
  const canEdit = hasPermission(user, permissionKey("employees", "edit"));
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState<string | undefined>();
  const primary = employee.departments.find((membership) => membership.isPrimary);
  const additional = employee.departments.filter((membership) => !membership.isPrimary);

  return (
    <section aria-labelledby="memberships-heading" className="space-y-8">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="memberships-heading" className="text-lg font-semibold text-foreground">
            Departments
          </h2>
          {canEdit && !editing ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSaved(undefined);
                setEditing(true);
              }}
            >
              Change departments
            </Button>
          ) : null}
        </div>
        {saved ? (
          <p role="status" className="text-sm text-success">
            {saved}
          </p>
        ) : null}
        {editing ? (
          <MembershipForm
            employee={employee}
            onCancel={() => setEditing(false)}
            onSaved={() => {
              setEditing(false);
              setSaved("Departments updated.");
            }}
          />
        ) : (
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            <div>
              <dt className="text-sm font-medium text-foreground">Primary</dt>
              <dd className="text-sm text-muted-foreground">{primary?.departmentName ?? "None"}</dd>
            </div>
            <div>
              <dt className="text-sm font-medium text-foreground">Additional</dt>
              <dd className="text-sm text-muted-foreground">
                {additional.length === 0
                  ? "None"
                  : additional.map((membership) => membership.departmentName).join(", ")}
              </dd>
            </div>
          </dl>
        )}
      </div>
      <MembershipHistory employeeId={employee.id} />
    </section>
  );
}
