import { type ErrorCode, type FieldError, problemSchema } from "@ghar/contracts";

/**
 * Every failed API call becomes an ApiError. `status` 0 means the request never got an HTTP response
 * (network failure, server down). Problem bodies are parsed with the contract schema; a body that does
 * not match is treated as a generic error so the UI never renders unvalidated server text.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode | "NETWORK_ERROR" | "INVALID_RESPONSE";
  readonly correlationId: string | undefined;
  readonly fieldErrors: readonly FieldError[];
  readonly requiredPermission: string | undefined;
  readonly retryAfterSeconds: number | undefined;
  /** DUPLICATE_RECORD only: the id of the existing record, present only when the caller may view it. */
  readonly existingId: string | undefined;

  constructor(init: {
    status: number;
    code: ApiError["code"];
    message: string;
    correlationId?: string | undefined;
    fieldErrors?: readonly FieldError[] | undefined;
    requiredPermission?: string | undefined;
    retryAfterSeconds?: number | undefined;
    existingId?: string | undefined;
  }) {
    super(init.message);
    this.name = "ApiError";
    this.status = init.status;
    this.code = init.code;
    this.correlationId = init.correlationId;
    this.fieldErrors = init.fieldErrors ?? [];
    this.requiredPermission = init.requiredPermission;
    this.retryAfterSeconds = init.retryAfterSeconds;
    this.existingId = init.existingId;
  }

  /** 401: the session is missing, expired, or still waiting for its second factor. */
  get isUnauthenticated(): boolean {
    return this.status === 401;
  }
  get isForbidden(): boolean {
    return this.status === 403;
  }
  /** 404 covers both "does not exist" and "outside your scope"; the UI must not distinguish them. */
  get isNotFound(): boolean {
    return this.status === 404;
  }
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError;
}

export async function apiErrorFromResponse(res: Response): Promise<ApiError> {
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = undefined;
  }
  const parsed = problemSchema.safeParse(body);
  if (parsed.success && parsed.data.status === res.status) {
    const p = parsed.data;
    return new ApiError({
      status: p.status,
      code: p.code,
      message: p.title,
      correlationId: p.correlationId,
      fieldErrors: p.fieldErrors,
      requiredPermission: p.requiredPermission,
      retryAfterSeconds: p.retryAfterSeconds,
      existingId: p.existingId,
    });
  }
  return new ApiError({
    status: res.status,
    code: res.status >= 500 ? "INTERNAL_ERROR" : "INVALID_RESPONSE",
    message: `Request failed (${res.status})`,
    correlationId: res.headers.get("x-request-id") ?? undefined,
  });
}
