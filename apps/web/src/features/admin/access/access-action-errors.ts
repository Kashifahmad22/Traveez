import { ApiError } from "@/lib/api/errors";

/** A 409 means the access changed since it was loaded; the caller shows the conflict panel. */
export function isVersionConflict(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409;
}

export function isForbiddenError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 403;
}
