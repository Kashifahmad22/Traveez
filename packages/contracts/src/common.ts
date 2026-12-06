/**
 * Common API contracts: identifiers, pagination, sorting, filtering, success and error envelopes.
 * See docs/API_CONTRACTS.md "Conventions".
 */
import { z } from "zod";

// ---- Identifiers -----------------------------------------------------------

/** All entity IDs are UUIDs (v7 generated server-side). */
export const idSchema = z.uuid();
export type Id = z.infer<typeof idSchema>;

/** Calendar date (no time zone), e.g. travel dates. */
export const calendarDateSchema = z.iso.date();
/** Instant in time, ISO-8601 UTC with `Z`. */
export const instantSchema = z.iso.datetime();

// ---- Pagination ------------------------------------------------------------

export const PAGE_SIZE_DEFAULT = 25;
export const PAGE_SIZE_MAX = 100;

/** Page-based list query (admin/list screens). Query-string values are coerced from strings. */
export const pageQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(PAGE_SIZE_MAX).default(PAGE_SIZE_DEFAULT),
});
export type PageQuery = z.infer<typeof pageQuerySchema>;

/** Cursor-based query (timeline, audit, message feeds). */
export const cursorQuerySchema = z.strictObject({
  cursor: z.string().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(PAGE_SIZE_MAX).default(PAGE_SIZE_DEFAULT),
});
export type CursorQuery = z.infer<typeof cursorQuerySchema>;

/** Page result. `total` counts only records within the caller's access scope. */
export function pageResultSchema<T extends z.ZodType>(item: T) {
  return z.strictObject({
    items: z.array(item),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1).max(PAGE_SIZE_MAX),
    total: z.number().int().min(0),
  });
}

export function cursorResultSchema<T extends z.ZodType>(item: T) {
  return z.strictObject({
    items: z.array(item),
    nextCursor: z.string().nullable(),
  });
}

// ---- Sorting ---------------------------------------------------------------

export type SortDirection = "asc" | "desc";
export interface SortTerm<F extends string> {
  field: F;
  direction: SortDirection;
}

/**
 * Builds a schema for `?sort=-updatedAt,name` that accepts only whitelisted fields.
 * Output: array of { field, direction }. Duplicate fields are rejected.
 */
export function sortParamSchema<const F extends readonly [string, ...string[]]>(allowed: F) {
  const allowedSet = new Set<string>(allowed);
  return z
    .string()
    .max(200)
    .transform((raw, ctx): SortTerm<F[number]>[] => {
      const terms: SortTerm<F[number]>[] = [];
      const seen = new Set<string>();
      for (const part of raw.split(",")) {
        const token = part.trim();
        if (!token) continue;
        const direction: SortDirection = token.startsWith("-") ? "desc" : "asc";
        const field = token.replace(/^[-+]/, "");
        if (!allowedSet.has(field)) {
          ctx.addIssue({ code: "custom", message: `Sorting by '${field}' is not allowed` });
          return z.NEVER;
        }
        if (seen.has(field)) {
          ctx.addIssue({ code: "custom", message: `Duplicate sort field '${field}'` });
          return z.NEVER;
        }
        seen.add(field);
        terms.push({ field: field as F[number], direction });
      }
      return terms;
    });
}

// ---- Filtering -------------------------------------------------------------

/**
 * Builds a strict filter schema from a whitelist of field schemas. Unknown filter keys are rejected,
 * so clients cannot filter on fields the endpoint does not expose. Filters only ever NARROW results;
 * the server always ANDs them with the caller's access scope.
 */
export function filterSchema<S extends z.ZodRawShape>(fields: S) {
  return z.strictObject(fields).partial();
}

// ---- Success envelopes -----------------------------------------------------

/** For action endpoints with nothing else to return. */
export const okResponseSchema = z.strictObject({ ok: z.literal(true) });
/** For create endpoints: the new resource's id. */
export const createdResponseSchema = z.strictObject({ id: idSchema });

// ---- Errors (RFC 9457 problem+json) ---------------------------------------

export const ERROR_CODES = [
  "VALIDATION_FAILED",
  "UNAUTHENTICATED",
  "SESSION_EXPIRED",
  "TOTP_REQUIRED",
  "FORBIDDEN",
  "NOT_FOUND",
  "VERSION_CONFLICT",
  "IDEMPOTENCY_CONFLICT",
  "RATE_LIMITED",
  "BUSINESS_RULE_VIOLATION",
  /** 409: a unique business key (e.g. a customer phone number) is already taken (D-062). */
  "DUPLICATE_RECORD",
  "INTERNAL_ERROR",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];
export const errorCodeSchema = z.enum(ERROR_CODES);

export const fieldErrorSchema = z.strictObject({
  /** Dot path of the offending field, e.g. "grants.3.scope". Empty string = whole body. */
  path: z.string().max(200),
  code: z.string().min(1).max(64),
  message: z.string().min(1).max(500),
});
export type FieldError = z.infer<typeof fieldErrorSchema>;

/** Fields every problem carries (exported for problem schemas defined in other contract files). */
export const problemBase = {
  type: z.string().min(1).max(200),
  title: z.string().min(1).max(200),
  detail: z.string().max(1000).optional(),
  instance: z.string().max(500).optional(),
  /** Request correlation id for support; never contains user data. */
  correlationId: z.string().min(1).max(100),
};

/** Generic problem shape: every error response parses with this. */
export const problemSchema = z.strictObject({
  ...problemBase,
  status: z.number().int().min(400).max(599),
  code: errorCodeSchema,
  fieldErrors: z.array(fieldErrorSchema).optional(),
  requiredPermission: z.string().optional(),
  currentRevision: z.string().optional(),
  updatedBy: z.string().optional(),
  updatedAt: instantSchema.optional(),
  retryAfterSeconds: z.number().int().min(0).optional(),
  /** DUPLICATE_RECORD only, and only when the caller may view the existing record. */
  existingId: idSchema.optional(),
});
export type Problem = z.infer<typeof problemSchema>;

export const validationErrorSchema = z.strictObject({
  ...problemBase,
  status: z.literal(400),
  code: z.literal("VALIDATION_FAILED"),
  fieldErrors: z.array(fieldErrorSchema).min(1),
});

export const unauthorizedErrorSchema = z.strictObject({
  ...problemBase,
  status: z.literal(401),
  code: z.enum(["UNAUTHENTICATED", "SESSION_EXPIRED", "TOTP_REQUIRED"]),
});

/**
 * Access denied at module/action level (the caller lacks the permission entirely).
 * `requiredPermission` may be included because it reveals nothing about any record.
 */
export const forbiddenErrorSchema = z.strictObject({
  ...problemBase,
  status: z.literal(403),
  code: z.literal("FORBIDDEN"),
  requiredPermission: z.string().optional(),
});

/** Fixed, record-agnostic copy used for every 404 (EMPLOYEE_ACCESS §8). */
export const NOT_FOUND_DETAIL =
  "The requested resource was not found or you do not have access to it.";

/**
 * Not found OR outside the caller's scope. These two cases MUST be indistinguishable:
 * same status, code, title and detail, and no record identifiers or hints.
 */
export const notFoundErrorSchema = z.strictObject({
  ...problemBase,
  status: z.literal(404),
  code: z.literal("NOT_FOUND"),
  detail: z.literal(NOT_FOUND_DETAIL),
});

export const conflictErrorSchema = z.strictObject({
  ...problemBase,
  status: z.literal(409),
  code: z.enum(["VERSION_CONFLICT", "IDEMPOTENCY_CONFLICT"]),
  currentRevision: z.string().optional(),
  updatedBy: z.string().optional(),
  updatedAt: instantSchema.optional(),
});

/** Convert a ZodError into contract field errors (used by the API's validation pipe and by forms). */
export function zodIssuesToFieldErrors(error: z.ZodError): FieldError[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join("."),
    code: issue.code,
    message: issue.message,
  }));
}
