import type { ReactNode } from "react";
import type { FieldValues, Path, UseFormSetError } from "react-hook-form";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";

/** Label, control and error text for one CRM form field. The control gets `fieldProps(...)`. */
export function CrmField({
  id,
  label,
  error,
  children,
}: {
  id: string;
  label: string;
  error: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}

/** Accessibility attributes that tie a control to its error text. */
export function fieldProps(id: string, error: string | undefined) {
  return {
    id,
    "aria-invalid": error ? (true as const) : undefined,
    "aria-describedby": error ? `${id}-error` : undefined,
  };
}

/**
 * Puts contract issues on the matching form fields (path equals a field name). Issues that match no
 * field are returned so the form can show them at form level.
 */
export function applyFieldIssues<T extends FieldValues>(
  issues: readonly { path: string; message: string }[],
  fieldNames: readonly string[],
  setError: UseFormSetError<T>,
): string[] {
  const unmatched: string[] = [];
  for (const issue of issues) {
    if (fieldNames.includes(issue.path)) {
      setError(issue.path as Path<T>, { type: "server", message: issue.message });
    } else {
      unmatched.push(issue.message);
    }
  }
  return unmatched;
}
