import type { FieldError } from "@ghar/contracts";
import type { ZodError } from "zod";
import { catalogCodeMessage } from "../messages";

/** One problem on a form: on a named field, or on the form as a whole ("form"). */
export interface FormIssue<F extends string> {
  field: F | "form";
  message: string;
}

function asField<F extends string>(key: PropertyKey | undefined, fields: readonly F[]): F | "form" {
  return typeof key === "string" && (fields as readonly string[]).includes(key)
    ? (key as F)
    : "form";
}

/** Client-side plan problems (zod issues from the contract schema). */
export function issuesFromZod<F extends string>(
  error: ZodError,
  fields: readonly F[],
): FormIssue<F>[] {
  return error.issues.map((issue) => ({
    field: asField(issue.path[0], fields),
    message: issue.message,
  }));
}

/**
 * Server field errors (400). A known contract code wins over the server's text, so the copy is the same
 * everywhere; unknown fields fall back to the form as a whole.
 */
export function issuesFromApi<F extends string>(
  fieldErrors: readonly FieldError[],
  fields: readonly F[],
): FormIssue<F>[] {
  return fieldErrors.map((issue) => ({
    field: asField(issue.path.split(".")[0], fields),
    message: catalogCodeMessage(issue.code) ?? issue.message,
  }));
}

/** Errors keyed by field, first message wins. Form-level messages are not keyed. */
export function errorsByField<F extends string>(
  issues: readonly FormIssue<F>[],
): Partial<Record<F, string>> {
  const map: Partial<Record<F, string>> = {};
  for (const issue of issues) {
    if (issue.field !== "form") map[issue.field] ??= issue.message;
  }
  return map;
}

/** The first form-level message, if any. */
export function formLevelMessage<F extends string>(
  issues: readonly FormIssue<F>[],
): string | undefined {
  return issues.find((issue) => issue.field === "form")?.message;
}
