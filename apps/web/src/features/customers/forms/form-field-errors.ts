import type { FieldErrors, FieldPath, UseFormSetError } from "react-hook-form";
import type { CustomerFormValues } from "./customer-form-values";

type Name = FieldPath<CustomerFormValues>;

/**
 * Maps a contract path ("phone", "alternatePhones.2", "stateCode") to the form field name. Alternate
 * numbers are rows of { value }, so index N becomes "alternatePhones.N.value". Unknown paths return
 * undefined and are shown as a form-level message instead.
 */
export function formFieldFor(path: string): Name | undefined {
  const alternate = /^alternatePhones\.([0-9]+)$/.exec(path);
  if (alternate?.[1] !== undefined) return `alternatePhones.${alternate[1]}.value` as Name;
  const known: readonly string[] = [
    "type",
    "displayName",
    "phone",
    "email",
    "city",
    "country",
    "stateCode",
    "gstin",
    "source",
    "tags",
    "ownerEmployeeId",
  ];
  return known.includes(path) ? (path as Name) : undefined;
}

/** Sets field errors for the given contract issues. Returns the messages that matched no field. */
export function applyFieldIssues(
  issues: readonly { path: string; message: string }[],
  setError: UseFormSetError<CustomerFormValues>,
): string[] {
  const unmatched: string[] = [];
  for (const issue of issues) {
    const field = formFieldFor(issue.path);
    if (field) setError(field, { type: "server", message: issue.message });
    else unmatched.push(issue.message);
  }
  return unmatched;
}

export function hasFieldErrors(errors: FieldErrors<CustomerFormValues>): boolean {
  return Object.keys(errors).length > 0;
}
