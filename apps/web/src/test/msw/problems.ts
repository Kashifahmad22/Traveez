import { HttpResponse } from "msw";

const TITLES: Record<string, string> = {
  UNAUTHENTICATED: "Sign in required",
  SESSION_EXPIRED: "Your session has expired",
  TOTP_REQUIRED: "Two-factor verification is required",
  FORBIDDEN: "Forbidden",
  NOT_FOUND: "Not found",
  VALIDATION_FAILED: "Validation failed",
  RATE_LIMITED: "Too many attempts",
};

/** RFC 9457 problem response. Only contract fields are included (the schema is strict). */
export function problem(
  status: number,
  code: string,
  extra: {
    fieldErrors?: { path: string; code: string; message: string }[];
    requiredPermission?: string;
    retryAfterSeconds?: number;
    existingId?: string;
    currentRevision?: string;
  } = {},
) {
  return HttpResponse.json(
    {
      type: "about:blank",
      title: TITLES[code] ?? "Request failed",
      status,
      code,
      correlationId: "corr-test-123",
      ...(code === "NOT_FOUND"
        ? { detail: "The requested resource was not found or you do not have access to it." }
        : {}),
      ...extra,
    },
    { status, headers: { "Content-Type": "application/problem+json" } },
  );
}
