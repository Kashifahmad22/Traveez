import { Link } from "react-router";
import type { EmployeeSummary } from "@ghar/contracts";
import { OwnerBadge, StatusBadge } from "./employee-badges";
import { formatLastLogin } from "./format-last-login";

export function EmployeeTable({ employees }: { employees: readonly EmployeeSummary[] }) {
  return (
    <div className="overflow-x-auto rounded-md border border-border bg-surface">
      <table className="w-full min-w-[760px] text-left text-sm">
        <caption className="sr-only">Employees</caption>
        <thead className="bg-muted text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Name
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Email
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Department
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Designation
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Status
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Last login
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Owner
            </th>
          </tr>
        </thead>
        <tbody>
          {employees.map((employee) => (
            <tr key={employee.id} className="border-t border-border">
              <td className="px-3 py-2">
                <Link
                  to={`/team/employees/${employee.id}`}
                  className="font-medium text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {employee.name}
                </Link>
              </td>
              <td className="px-3 py-2 text-muted-foreground">{employee.email}</td>
              <td className="px-3 py-2">{employee.primaryDepartment?.name ?? "—"}</td>
              <td className="px-3 py-2">{employee.designation ?? "—"}</td>
              <td className="px-3 py-2">
                <StatusBadge status={employee.status} />
              </td>
              <td className="px-3 py-2 whitespace-nowrap">
                {formatLastLogin(employee.lastLoginAt)}
              </td>
              <td className="px-3 py-2">{employee.isOwner ? <OwnerBadge /> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
