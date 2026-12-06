import { ApiError } from "@/lib/api/errors";

export const NETWORK_MESSAGE = "Cannot reach the server. Check your connection and try again.";
export const GENERIC_AUTH_MESSAGE = "Something went wrong. Try again.";
export const INVALID_CODE_MESSAGE =
  "That code is not valid. Check your authenticator app and try again.";

export function rateLimitMessage(retryAfterSeconds: number | undefined): string {
  if (retryAfterSeconds === undefined) return "Too many attempts. Try again later.";
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `Too many attempts. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
}

/** Message for a failed password step. Never echoes the submitted password. */
export function loginErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return GENERIC_AUTH_MESSAGE;
  if (error.status === 0) return NETWORK_MESSAGE;
  if (error.status === 401) return "Email or password is incorrect.";
  if (error.status === 429) return rateLimitMessage(error.retryAfterSeconds);
  return GENERIC_AUTH_MESSAGE;
}

/** Message for a failed TOTP verify or enrolment confirm. */
export function totpErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return GENERIC_AUTH_MESSAGE;
  if (error.status === 0) return NETWORK_MESSAGE;
  if (error.status === 429) return rateLimitMessage(error.retryAfterSeconds);
  if (error.fieldErrors.some((f) => f.code === "invalid_totp")) return INVALID_CODE_MESSAGE;
  return GENERIC_AUTH_MESSAGE;
}
