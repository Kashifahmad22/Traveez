import { Link } from "react-router";
import type { EmployeeSummary } from "@ghar/contracts";
import { OwnerBadge, StatusBadge } from "./employee-badges";
import { formatLastLogin } from "./format-last-login";

/** Mobile layout: one stacked card per employee, the whole card is the link to the record. */
export function EmployeeCards({ employees }: { employees: readonly EmployeeSummary[] }) {
  return (
    <ul className="space-y-3" aria-label="Employees">
      {employees.map((employee) => (
        <li key={employee.id}>
          <Link
            to={`/team/employees/${employee.id}`}
            className="block rounded-md border border-border bg-surface p-4 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-accent">{employee.name}</span>
              <StatusBadge status={employee.status} />
              {employee.isOwner ? <OwnerBadge /> : null}
            </div>
            <p className="mt-1 break-all text-sm text-muted-foreground">{employee.email}</p>
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Department</dt>
              <dd>{employee.primaryDepartment?.name ?? "—"}</dd>
              <dt className="text-muted-foreground">Designation</dt>
              <dd>{employee.designation ?? "—"}</dd>
              <dt className="text-muted-foreground">Last login</dt>
              <dd>{formatLastLogin(employee.lastLoginAt)}</dd>
            </dl>
          </Link>
        </li>
      ))}
    </ul>
  );
}
