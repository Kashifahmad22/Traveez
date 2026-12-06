import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type { EmployeeSummary } from "@ghar/contracts";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "../employees/employee-badges";
import { adminApi } from "../api/admin-api";
import { adminKeys } from "../query-keys";

export interface PickedEmployee {
  id: string;
  name: string;
  email: string;
}

export const PICKER_MIN_CHARS = 2;
export const PICKER_DEBOUNCE_MS = 300;
const PICKER_RESULTS = 10;

export interface EmployeePickerProps {
  label: string;
  value: PickedEmployee | undefined;
  onChange: (next: PickedEmployee | undefined) => void;
  /** Hide results that must not be chosen (for example the current assignee). Cosmetic; the API decides. */
  exclude?: (employee: EmployeeSummary) => boolean;
  error?: string | undefined;
}

/**
 * Employee search for choosing one employee (assignment transfer, audit filters). Results come from the
 * employee list endpoint, so the server applies the caller's scope. Keyboard users can Tab through the
 * result buttons; Enter or Space selects one.
 */
export function EmployeePicker({ label, value, onChange, exclude, error }: EmployeePickerProps) {
  const inputId = useId();
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    const next = text.trim();
    const timer = window.setTimeout(() => setSearch(next), PICKER_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [text]);

  const enabled = search.length >= PICKER_MIN_CHARS;
  const query = { page: 1, pageSize: PICKER_RESULTS, q: search };
  const results = useQuery({
    queryKey: adminKeys.employees(query),
    queryFn: ({ signal }) => adminApi.listEmployees(query, signal),
    enabled,
  });

  return (
    <div className="space-y-2">
      <Label htmlFor={inputId}>{label}</Label>
      {value ? (
        <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-surface p-3">
          <p className="text-sm">
            <span className="font-medium text-foreground">{value.name}</span>{" "}
            <span className="text-muted-foreground">{value.email}</span>
          </p>
          <Button variant="ghost" size="sm" onClick={() => onChange(undefined)}>
            Change
          </Button>
        </div>
      ) : (
        <>
          <Input
            id={inputId}
            type="search"
            autoComplete="off"
            maxLength={100}
            value={text}
            placeholder="Type a name or email"
            aria-describedby={error ? `${hintId} ${errorId}` : hintId}
            aria-invalid={error ? true : undefined}
            onChange={(event) => setText(event.target.value)}
          />
          <p id={hintId} className="text-xs text-muted-foreground">
            Type at least {PICKER_MIN_CHARS} characters.
          </p>
          {enabled ? (
            <PickerResults
              query={search}
              results={results}
              exclude={exclude}
              onPick={(picked) => {
                setText("");
                setSearch("");
                onChange(picked);
              }}
            />
          ) : null}
        </>
      )}
      <FieldError id={errorId} message={error} />
    </div>
  );
}

function PickerResults({
  query,
  results,
  exclude,
  onPick,
}: {
  query: string;
  results: UseQueryResult<{ items: EmployeeSummary[] }, unknown>;
  exclude: EmployeePickerProps["exclude"];
  onPick: (picked: PickedEmployee) => void;
}) {
  if (results.isPending) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Searching...
      </p>
    );
  }
  if (results.isError) {
    return (
      <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-danger">
        Could not search employees.
        <Button variant="outline" size="sm" onClick={() => void results.refetch()}>
          Retry
        </Button>
      </p>
    );
  }
  const items = results.data.items.filter((employee) => !exclude?.(employee));
  if (items.length === 0) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        No employees match &ldquo;{query}&rdquo;.
      </p>
    );
  }
  return (
    <ul
      aria-label="Matching employees"
      className="divide-y divide-border rounded-md border border-border"
    >
      {items.map((employee) => (
        <li key={employee.id}>
          <button
            type="button"
            onClick={() => onPick({ id: employee.id, name: employee.name, email: employee.email })}
            className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span>
              <span className="font-medium text-foreground">{employee.name}</span>{" "}
              <span className="text-muted-foreground">{employee.email}</span>
            </span>
            <StatusBadge status={employee.status} />
          </button>
        </li>
      ))}
    </ul>
  );
}
