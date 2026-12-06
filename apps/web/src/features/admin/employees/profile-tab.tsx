import type { EmployeeDetail } from "@ghar/contracts";
import { hasPermission, permissionKey } from "@ghar/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { formatCalendarDate } from "@/lib/format-date";
import { formatLastLogin } from "./format-last-login";
import { ProfileEditForm } from "./profile-edit-form";

export function ProfileTab({ employee }: { employee: EmployeeDetail }) {
  const user = useAuthenticatedUser();
  const canEdit = hasPermission(user, permissionKey("employees", "edit"));
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState<string | undefined>();

  return (
    <section aria-labelledby="profile-heading" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="profile-heading" className="text-lg font-semibold text-foreground">
          Profile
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
            Edit profile
          </Button>
        ) : null}
      </div>
      {saved ? (
        <p role="status" className="text-sm text-success">
          {saved}
        </p>
      ) : null}
      {editing ? (
        <ProfileEditForm
          employee={employee}
          onCancel={() => setEditing(false)}
          onSaved={(message) => {
            setEditing(false);
            setSaved(message);
          }}
        />
      ) : (
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          <Field label="Email" value={employee.email} />
          <Field label="Phone" value={employee.phoneE164} />
          <Field label="Employee code" value={employee.employeeCode} />
          <Field label="Designation" value={employee.designation} />
          <Field
            label="Join date"
            value={employee.joinDate ? formatCalendarDate(employee.joinDate) : null}
          />
          <Field label="Last login" value={formatLastLogin(employee.lastLoginAt)} />
          <div className="sm:col-span-2">
            <dt className="text-sm text-muted-foreground">Departments</dt>
            <dd className="mt-1 text-sm text-foreground">
              {employee.departments.length === 0 ? (
                "None"
              ) : (
                <ul className="space-y-1">
                  {employee.departments.map((membership) => (
                    <li key={membership.departmentId}>
                      {membership.departmentName}
                      {membership.isPrimary ? " (primary)" : ""}
                    </li>
                  ))}
                </ul>
              )}
            </dd>
          </div>
        </dl>
      )}
    </section>
  );
}

function Field({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-sm text-foreground">{value ? value : "—"}</dd>
    </div>
  );
}
