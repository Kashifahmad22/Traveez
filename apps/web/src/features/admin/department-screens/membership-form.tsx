import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type EmployeeDetail, updateDepartmentMembershipsRequestSchema } from "@ghar/contracts";
import { useId, useState, type FormEvent } from "react";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { isForbiddenError } from "../access/access-action-errors";
import { adminApi } from "../api/admin-api";
import { FORBIDDEN_CHANGE_MESSAGE, mutationErrorMessage } from "../api-messages";
import { useDepartments } from "../departments";
import { adminKeys } from "../query-keys";

interface Option {
  id: string;
  name: string;
  archived: boolean;
}

/**
 * Primary and additional departments. The additional list never includes the primary: choosing a new
 * primary removes it from the additional selection. Archived departments stay selectable only when
 * the employee already belongs to them.
 */
export function MembershipForm({
  employee,
  onCancel,
  onSaved,
}: {
  employee: EmployeeDetail;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const active = useDepartments();
  const archivedList = useQuery({
    queryKey: adminKeys.departments(true),
    queryFn: ({ signal }) => adminApi.listDepartments(true, signal),
    placeholderData: keepPreviousData,
  });
  const current = employee.departments;
  const [primaryId, setPrimaryId] = useState(
    () => current.find((membership) => membership.isPrimary)?.departmentId ?? "",
  );
  const [additionalIds, setAdditionalIds] = useState<string[]>(() =>
    current
      .filter((membership) => !membership.isPrimary)
      .map((membership) => membership.departmentId),
  );
  const [reason, setReason] = useState("");
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [submitError, setSubmitError] = useState<string | undefined>();
  const reasonId = useId();
  const primaryFieldId = useId();
  const errorId = `${reasonId}-error`;
  const mutation = useMutation({
    mutationFn: (body: Parameters<typeof adminApi.setMemberships>[1]) =>
      adminApi.setMemberships(employee.id, body),
  });

  if (active.isPending || archivedList.isPending)
    return <LoadingState label="Loading departments" />;
  if (active.isError)
    return <ApiErrorView error={active.error} onRetry={() => void active.refetch()} />;
  if (archivedList.isError) {
    return <ApiErrorView error={archivedList.error} onRetry={() => void archivedList.refetch()} />;
  }

  // Active departments, plus any archived department the employee still belongs to (shown, marked).
  const byId = new Map<string, Option>();
  for (const department of active.data ?? []) {
    byId.set(department.id, { id: department.id, name: department.name, archived: false });
  }
  for (const membership of current) {
    if (!byId.has(membership.departmentId)) {
      byId.set(membership.departmentId, {
        id: membership.departmentId,
        name: membership.departmentName,
        archived: archivedList.data.some((d) => d.id === membership.departmentId && d.archived),
      });
    }
  }
  const options = [...byId.values()];
  const additionalOptions = options.filter((option) => option.id !== primaryId);

  function choosePrimary(next: string) {
    setPrimaryId(next);
    setAdditionalIds((prev) => prev.filter((id) => id !== next));
  }

  function toggleAdditional(id: string, on: boolean) {
    setAdditionalIds((prev) => {
      const without = prev.filter((existing) => existing !== id);
      return on ? [...without, id] : without;
    });
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(undefined);
    const body = {
      primaryDepartmentId: primaryId,
      additionalDepartmentIds: additionalOptions
        .map((option) => option.id)
        .filter((id) => additionalIds.includes(id)),
      reason,
    };
    const parsed = updateDepartmentMembershipsRequestSchema.safeParse(body);
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message ?? "Check the departments.");
      return;
    }
    setFieldError(undefined);
    try {
      await mutation.mutateAsync(parsed.data);
      void queryClient.invalidateQueries({ queryKey: adminKeys.employee(employee.id) });
      void queryClient.invalidateQueries({ queryKey: ["admin", "employees"] });
      void queryClient.invalidateQueries({ queryKey: adminKeys.membershipHistory(employee.id) });
      void queryClient.invalidateQueries({ queryKey: ["admin", "departments"] });
      onSaved();
    } catch (failure) {
      setSubmitError(
        isForbiddenError(failure) ? FORBIDDEN_CHANGE_MESSAGE : mutationErrorMessage(failure),
      );
    }
  }

  return (
    <form
      onSubmit={(event) => void onSubmit(event)}
      noValidate
      className="space-y-5 rounded-md border border-border bg-surface p-4"
    >
      <div className="space-y-2">
        <Label htmlFor={primaryFieldId}>Primary department</Label>
        <Select
          id={primaryFieldId}
          value={primaryId}
          onChange={(event) => choosePrimary(event.target.value)}
        >
          <option value="" disabled>
            Choose a department
          </option>
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.archived ? `${option.name} (archived)` : option.name}
            </option>
          ))}
        </Select>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-foreground">Additional departments</legend>
        {additionalOptions.length === 0 ? (
          <p className="text-sm text-muted-foreground">No other departments to add.</p>
        ) : (
          additionalOptions.map((option) => {
            const checkboxId = `${primaryFieldId}-add-${option.id}`;
            return (
              <div key={option.id} className="flex items-center gap-2">
                <input
                  id={checkboxId}
                  type="checkbox"
                  className="h-4 w-4 accent-accent focus-visible:outline-2 focus-visible:outline-ring"
                  checked={additionalIds.includes(option.id)}
                  onChange={(event) => toggleAdditional(option.id, event.target.checked)}
                />
                <label htmlFor={checkboxId} className="text-sm">
                  {option.archived ? `${option.name} (archived)` : option.name}
                </label>
              </div>
            );
          })
        )}
      </fieldset>
      <div className="space-y-2">
        <Label htmlFor={reasonId}>Reason</Label>
        <Textarea
          id={reasonId}
          value={reason}
          maxLength={500}
          aria-invalid={fieldError ? true : undefined}
          aria-describedby={fieldError ? errorId : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
        <FieldError id={errorId} message={fieldError} />
      </div>
      {submitError ? (
        <p role="alert" className="text-sm text-danger">
          {submitError}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending || primaryId === ""}>
          {mutation.isPending ? "Saving..." : "Save departments"}
        </Button>
      </div>
    </form>
  );
}
