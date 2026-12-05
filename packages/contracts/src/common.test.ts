import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  NOT_FOUND_DETAIL,
  conflictErrorSchema,
  cursorQuerySchema,
  cursorResultSchema,
  filterSchema,
  forbiddenErrorSchema,
  notFoundErrorSchema,
  okResponseSchema,
  pageQuerySchema,
  pageResultSchema,
  problemSchema,
  sortParamSchema,
  unauthorizedErrorSchema,
  validationErrorSchema,
  zodIssuesToFieldErrors,
} from "./common.js";

const base = { type: "about:blank", title: "Error", correlationId: "req_123" };

describe("pagination", () => {
  it("applies defaults and coerces query-string values", () => {
    expect(pageQuerySchema.parse({})).toEqual({ page: 1, pageSize: 25 });
    expect(pageQuerySchema.parse({ page: "3", pageSize: "50" })).toEqual({ page: 3, pageSize: 50 });
  });

  it("rejects out-of-range, non-integer and unknown params", () => {
    expect(pageQuerySchema.safeParse({ pageSize: "101" }).success).toBe(false);
    expect(pageQuerySchema.safeParse({ page: "0" }).success).toBe(false);
    expect(pageQuerySchema.safeParse({ page: "1.5" }).success).toBe(false);
    expect(pageQuerySchema.safeParse({ page: "1", ownerId: "x" }).success).toBe(false);
  });

  it("validates page and cursor results", () => {
    const item = z.strictObject({ id: z.string() });
    expect(
      pageResultSchema(item).safeParse({ items: [{ id: "a" }], page: 1, pageSize: 25, total: 1 })
        .success,
    ).toBe(true);
    expect(pageResultSchema(item).safeParse({ items: [], page: 1, pageSize: 25 }).success).toBe(
      false,
    );
    expect(cursorResultSchema(item).parse({ items: [], nextCursor: null })).toEqual({
      items: [],
      nextCursor: null,
    });
    expect(cursorQuerySchema.parse({ limit: "10" })).toEqual({ limit: 10 });
  });
});

describe("sorting & filtering", () => {
  const sort = sortParamSchema(["updatedAt", "name"] as const);

  it("parses whitelisted fields with direction", () => {
    expect(sort.parse("-updatedAt,name")).toEqual([
      { field: "updatedAt", direction: "desc" },
      { field: "name", direction: "asc" },
    ]);
  });

  it("rejects fields outside the whitelist and duplicates", () => {
    expect(sort.safeParse("costPaise").success).toBe(false);
    expect(sort.safeParse("name,-name").success).toBe(false);
  });

  it("filter schema allows only whitelisted keys", () => {
    const f = filterSchema({ status: z.enum(["NEW", "QUOTED"]) });
    expect(f.parse({})).toEqual({});
    expect(f.parse({ status: "NEW" })).toEqual({ status: "NEW" });
    expect(f.safeParse({ ownerId: "someone-else" }).success).toBe(false);
    expect(f.safeParse({ status: "HACKED" }).success).toBe(false);
  });
});

describe("success & error envelopes", () => {
  it("ok response", () => {
    expect(okResponseSchema.safeParse({ ok: true }).success).toBe(true);
    expect(okResponseSchema.safeParse({ ok: false }).success).toBe(false);
  });

  it("validation error requires at least one field error", () => {
    const v = {
      ...base,
      status: 400,
      code: "VALIDATION_FAILED",
      fieldErrors: [{ path: "grants.0.scope", code: "invalid_value", message: "Invalid scope" }],
    };
    expect(validationErrorSchema.safeParse(v).success).toBe(true);
    expect(validationErrorSchema.safeParse({ ...v, fieldErrors: [] }).success).toBe(false);
    expect(problemSchema.safeParse(v).success).toBe(true);
  });

  it("unauthorized accepts only auth-related codes", () => {
    expect(
      unauthorizedErrorSchema.safeParse({ ...base, status: 401, code: "SESSION_EXPIRED" }).success,
    ).toBe(true);
    expect(
      unauthorizedErrorSchema.safeParse({ ...base, status: 401, code: "FORBIDDEN" }).success,
    ).toBe(false);
  });

  it("forbidden may name the missing permission", () => {
    expect(
      forbiddenErrorSchema.safeParse({
        ...base,
        status: 403,
        code: "FORBIDDEN",
        requiredPermission: "hotels.view",
      }).success,
    ).toBe(true);
  });

  it("not-found uses fixed copy and cannot carry record hints", () => {
    const nf = { ...base, status: 404, code: "NOT_FOUND", detail: NOT_FOUND_DETAIL };
    expect(notFoundErrorSchema.safeParse(nf).success).toBe(true);
    // Different detail text would distinguish "missing" from "out of scope" → rejected.
    expect(notFoundErrorSchema.safeParse({ ...nf, detail: "Customer owned by S2" }).success).toBe(
      false,
    );
    // Extra fields (e.g. ownerId, requiredPermission) are rejected.
    expect(notFoundErrorSchema.safeParse({ ...nf, ownerId: "x" }).success).toBe(false);
    expect(
      notFoundErrorSchema.safeParse({ ...nf, requiredPermission: "customers.view" }).success,
    ).toBe(false);
  });

  it("conflict carries revision info", () => {
    expect(
      conflictErrorSchema.safeParse({
        ...base,
        status: 409,
        code: "VERSION_CONFLICT",
        currentRevision: "r7",
        updatedAt: "2026-12-06T10:00:00Z",
      }).success,
    ).toBe(true);
  });

  it("problem schema rejects unknown codes and non-error statuses", () => {
    expect(problemSchema.safeParse({ ...base, status: 200, code: "NOT_FOUND" }).success).toBe(
      false,
    );
    expect(problemSchema.safeParse({ ...base, status: 418, code: "TEAPOT" }).success).toBe(false);
  });

  it("converts Zod issues to field errors", () => {
    const r = z.strictObject({ a: z.object({ b: z.number() }) }).safeParse({ a: { b: "x" } });
    expect(r.success).toBe(false);
    if (!r.success) {
      const fe = zodIssuesToFieldErrors(r.error);
      expect(fe[0]?.path).toBe("a.b");
      expect(fe[0]?.code).toBe("invalid_type");
    }
  });
});
