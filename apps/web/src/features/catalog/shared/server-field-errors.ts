import { ApiError } from "@/lib/api/errors";
import { catalogCodeMessage } from "../messages";

/**
 * Server field errors (400, and 422 rules that name a field) keyed by the form field they belong to. The last
 * path segment is the field, so a nested path such as "occupancy.maxOccupancy" lands on maxOccupancy.
 */
export function serverErrorsByField<F extends string>(
  error: unknown,
  fields: readonly F[],
): Partial<Record<F, string>> {
  const out: Partial<Record<F, string>> = {};
  if (!(error instanceof ApiError)) return out;
  for (const issue of error.fieldErrors) {
    const key = issue.path.split(".").at(-1);
    if (key === undefined || !(fields as readonly string[]).includes(key)) continue;
    const field = key as F;
    out[field] ??= catalogCodeMessage(issue.code) ?? issue.message;
  }
  return out;
}

/** Field-keyed messages from a zod error, by the last segment of each issue path (first message wins). */
export function zodErrorsByField<F extends string>(
  issues: readonly { path: readonly PropertyKey[]; message: string }[],
  fields: readonly F[],
): Partial<Record<F, string>> {
  const out: Partial<Record<F, string>> = {};
  for (const issue of issues) {
    const key = issue.path.at(-1);
    if (typeof key !== "string" || !(fields as readonly string[]).includes(key)) continue;
    out[key as F] ??= issue.message;
  }
  return out;
}
