import { useQuery } from "@tanstack/react-query";
import { AUDIT_CATEGORIES } from "@ghar/contracts";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { adminApi } from "../api/admin-api";
import { EmployeePicker, type PickedEmployee } from "../shared/employee-picker";
import { shortId } from "../shared/short-id";
import { adminKeys } from "../query-keys";
import {
  actionGroups,
  type AuditFilters,
  CATEGORY_LABELS,
  humanizeAction,
  MODULE_OPTIONS,
} from "./audit-model";

/** URL parameter names to change; an undefined value removes the parameter. */
export type AuditPatch = Partial<
  Record<
    "category" | "action" | "module" | "employee" | "actor" | "from" | "to",
    string | undefined
  >
>;

/** The label for a picked employee, from the employee detail (cached and shared with the detail page). */
function usePickedEmployee(id: string | undefined): PickedEmployee | undefined {
  const detail = useQuery({
    queryKey: adminKeys.employee(id ?? ""),
    queryFn: ({ signal }) => adminApi.getEmployee(id ?? "", signal),
    enabled: id !== undefined,
  });
  if (!id) return undefined;
  return {
    id,
    name: detail.data?.name ?? `Employee ${shortId(id)}`,
    email: detail.data?.email ?? "",
  };
}

export interface AuditFilterBarProps {
  filters: AuditFilters;
  rangeError: string | undefined;
  onPatch: (patch: AuditPatch) => void;
  onClear: () => void;
}

/** Filters for the audit log. Each change is written to the URL, so a filtered view can be bookmarked. */
export function AuditFilterBar({ filters, rangeError, onPatch, onClear }: AuditFilterBarProps) {
  const ids = {
    category: useId(),
    action: useId(),
    module: useId(),
    from: useId(),
    to: useId(),
  };
  const about = usePickedEmployee(filters.employeeId);
  const actor = usePickedEmployee(filters.actorEmployeeId);
  const active =
    filters.category !== undefined ||
    filters.action !== undefined ||
    filters.module !== undefined ||
    filters.employeeId !== undefined ||
    filters.actorEmployeeId !== undefined ||
    filters.from !== undefined ||
    filters.to !== undefined;

  return (
    <form
      role="search"
      aria-label="Filter audit events"
      onSubmit={(event) => event.preventDefault()}
      className="space-y-4"
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-2">
          <Label htmlFor={ids.category}>Category</Label>
          <Select
            id={ids.category}
            value={filters.category ?? ""}
            onChange={(event) => onPatch({ category: event.target.value || undefined })}
          >
            <option value="">All categories</option>
            {AUDIT_CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {CATEGORY_LABELS[category]}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor={ids.action}>Action</Label>
          <Select
            id={ids.action}
            value={filters.action ?? ""}
            onChange={(event) => onPatch({ action: event.target.value || undefined })}
          >
            <option value="">All actions</option>
            {actionGroups().map((group) => (
              <optgroup key={group.category} label={group.label}>
                {group.actions.map((action) => (
                  <option key={action} value={action}>
                    {humanizeAction(action)}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor={ids.module}>Module</Label>
          <Select
            id={ids.module}
            value={filters.module ?? ""}
            onChange={(event) => onPatch({ module: event.target.value || undefined })}
          >
            <option value="">All modules</option>
            {MODULE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor={ids.from}>From (IST)</Label>
          <Input
            id={ids.from}
            type="date"
            value={filters.from ?? ""}
            aria-invalid={rangeError ? true : undefined}
            onChange={(event) => onPatch({ from: event.target.value || undefined })}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={ids.to}>To (IST)</Label>
          <Input
            id={ids.to}
            type="date"
            value={filters.to ?? ""}
            aria-invalid={rangeError ? true : undefined}
            aria-describedby={rangeError ? "audit-range-error" : undefined}
            onChange={(event) => onPatch({ to: event.target.value || undefined })}
          />
        </div>
        <EmployeePicker
          label="About employee"
          value={about}
          onChange={(picked) => onPatch({ employee: picked?.id })}
        />
        <EmployeePicker
          label="Actor"
          value={actor}
          onChange={(picked) => onPatch({ actor: picked?.id })}
        />
      </div>
      <FieldError id="audit-range-error" message={rangeError} />
      {active ? (
        <div>
          <Button variant="ghost" size="sm" onClick={onClear}>
            Clear filters
          </Button>
        </div>
      ) : null}
    </form>
  );
}
