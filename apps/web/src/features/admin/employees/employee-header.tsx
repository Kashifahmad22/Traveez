import type { EmployeeDetail } from "@ghar/contracts";
import { OwnerBadge, StatusBadge } from "./employee-badges";

export function EmployeeHeader({ employee }: { employee: EmployeeDetail }) {
  return (
    <header className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <h1 id="employee-heading" className="text-2xl font-semibold text-foreground">
          {employee.name}
        </h1>
        <StatusBadge status={employee.status} />
        {employee.isOwner ? <OwnerBadge /> : null}
      </div>
      <p className="text-sm text-muted-foreground">
        {employee.email}
        {employee.designation ? ` · ${employee.designation}` : ""}
      </p>
      <p className="text-sm text-muted-foreground">
        Primary department: {employee.primaryDepartment?.name ?? "None"}
      </p>
    </header>
  );
}
