import { CSRF_HEADER_NAME, okResponseSchema } from "@ghar/contracts";
import { describe, expect, it, vi } from "vitest";
import { createApiClient, resolveApiBaseUrl } from "./client";
import { readCsrfCookie } from "./csrf";
import { ApiError } from "./errors";

type Call = { url: string; init: RequestInit };

function json(status: number, body: unknown, contentType = "application/json"): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": contentType } });
}

function problem(status: number, code: string, extra: Record<string, unknown> = {}): Response {
  return json(
    status,
    { type: "about:blank", title: "x", status, code, correlationId: "corr-1", ...extra },
    "application/problem+json",
  );
}

function harness(responses: Response[], csrf: string | null = "tok.mac") {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    const next = responses.shift();
    if (!next) throw new Error("unexpected request");
    return next;
  });
  const onAuthFailure = vi.fn();
  const client = createApiClient({
    baseUrl: "/api/v1",
    fetch: fetchMock as unknown as typeof fetch,
    onAuthFailure,
    readCsrf: () => csrf ?? undefined,
  });
  return { client, calls, onAuthFailure };
}

function headers(call: Call | undefined): Record<string, string> {
  return (call?.init.headers ?? {}) as Record<string, string>;
}

describe("resolveApiBaseUrl", () => {
  it("defaults to /api/v1 and strips trailing slashes", () => {
    expect(resolveApiBaseUrl(undefined)).toBe("/api/v1");
    expect(resolveApiBaseUrl("/api/v1/")).toBe("/api/v1");
  });
  it.each(["https://evil.example/api", "//evil.example/api", "api/v1", "/\\evil"])(
    "rejects a non same-origin base URL %s",
    (value) => expect(() => resolveApiBaseUrl(value)).toThrow(/same-origin path/),
  );
});

describe("api client", () => {
  it("sends same-origin credentials and disables the HTTP cache on every request", async () => {
    const { client, calls } = harness([json(200, { ok: true })]);
    await client.get("/health-like", okResponseSchema);
    expect(calls[0]?.url).toBe("/api/v1/health-like");
    expect(calls[0]?.init.credentials).toBe("same-origin");
    expect(calls[0]?.init.cache).toBe("no-store");
  });

  it("does not send the CSRF header on GET", async () => {
    const { client, calls } = harness([json(200, { ok: true })]);
    await client.get("/x", okResponseSchema);
    expect(headers(calls[0])[CSRF_HEADER_NAME]).toBeUndefined();
  });

  it("echoes the CSRF cookie in x-csrf-token on mutations", async () => {
    const { client, calls } = harness([json(200, { ok: true })], "abc.def");
    await client.post("/auth/logout", undefined, okResponseSchema);
    expect(headers(calls[0])[CSRF_HEADER_NAME]).toBe("abc.def");
  });

  it("fetches GET /auth/csrf once when the cookie is missing, then sends the new token", async () => {
    const token = "n".repeat(43) + "." + "m".repeat(64);
    const { client, calls } = harness(
      [json(200, { csrfToken: token }), json(200, { ok: true })],
      null,
    );
    await client.post("/auth/logout", undefined, okResponseSchema);
    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      "GET /api/v1/auth/csrf",
      "POST /api/v1/auth/logout",
    ]);
    expect(headers(calls[1])[CSRF_HEADER_NAME]).toBe(token);
  });

  it("sends no CSRF header and fetches no token for csrf: none (login)", async () => {
    const { client, calls } = harness([json(200, { ok: true })], null);
    await client.post("/auth/login", { a: 1 }, okResponseSchema, { csrf: "none" });
    expect(calls).toHaveLength(1);
    expect(headers(calls[0])[CSRF_HEADER_NAME]).toBeUndefined();
  });

  it("reports unhandled 401s to the auth layer with the contract code", async () => {
    const { client, onAuthFailure } = harness([problem(401, "SESSION_EXPIRED")]);
    await expect(client.get("/me", okResponseSchema)).rejects.toMatchObject({
      status: 401,
      code: "SESSION_EXPIRED",
    });
    expect(onAuthFailure).toHaveBeenCalledTimes(1);
  });

  it("does not report 401 when the caller handles it (wrong password at login)", async () => {
    const { client, onAuthFailure } = harness([problem(401, "UNAUTHENTICATED")]);
    await expect(
      client.post("/auth/login", {}, okResponseSchema, { csrf: "none", handles401: true }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(onAuthFailure).not.toHaveBeenCalled();
  });

  it("parses 403 and 404 problems without calling the auth layer", async () => {
    const { client, onAuthFailure } = harness([
      problem(403, "FORBIDDEN", { requiredPermission: "employees.view" }),
      problem(404, "NOT_FOUND", {
        detail: "The requested resource was not found or you do not have access to it.",
      }),
    ]);
    const forbidden = await client.get("/a", okResponseSchema).catch((e: unknown) => e);
    const missing = await client.get("/b", okResponseSchema).catch((e: unknown) => e);
    expect(forbidden).toMatchObject({ isForbidden: true, requiredPermission: "employees.view" });
    expect(missing).toMatchObject({ isNotFound: true, correlationId: "corr-1" });
    expect(onAuthFailure).not.toHaveBeenCalled();
  });

  it("rejects a success body that does not match the contract", async () => {
    const { client } = harness([json(200, { ok: "yes" })]);
    await expect(client.get("/x", okResponseSchema)).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });
  });

  it("maps a network failure to status 0", async () => {
    const client = createApiClient({
      baseUrl: "/api/v1",
      fetch: (async () => {
        throw new TypeError("Failed to fetch");
      }) as unknown as typeof fetch,
      readCsrf: () => undefined,
    });
    await expect(client.get("/x", okResponseSchema)).rejects.toMatchObject({
      status: 0,
      code: "NETWORK_ERROR",
    });
  });

  it("refuses protocol-relative paths", async () => {
    const { client } = harness([]);
    await expect(client.get("//evil.example/x", okResponseSchema)).rejects.toThrow();
  });
});

describe("readCsrfCookie", () => {
  it("reads gb_csrf among other cookies and decodes it", () => {
    expect(readCsrfCookie("a=1; gb_csrf=abc.d%2Fe; b=2")).toBe("abc.d/e");
    expect(readCsrfCookie("gb_csrf_other=1")).toBeUndefined();
    expect(readCsrfCookie("")).toBeUndefined();
  });
});

describe("api client getBlob", () => {
  const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]); // "%PDF-"

  it("returns the binary body with the same credentials and no-store cache, and sends no CSRF header", async () => {
    const { client, calls } = harness([
      new Response(pdfBytes, { status: 200, headers: { "Content-Type": "application/pdf" } }),
    ]);
    const blob = await client.getBlob("/quotations/q1/versions/1/pdf", {
      expectedType: "application/pdf",
    });
    expect(blob.type).toBe("application/pdf");
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(pdfBytes);
    expect(calls[0]?.url).toBe("/api/v1/quotations/q1/versions/1/pdf");
    expect(calls[0]?.init.method).toBe("GET");
    expect(calls[0]?.init.credentials).toBe("same-origin");
    expect(calls[0]?.init.cache).toBe("no-store");
    expect(headers(calls[0])[CSRF_HEADER_NAME]).toBeUndefined();
    expect(headers(calls[0]).Accept).toBe("application/pdf");
  });

  it("rejects a body whose content type is not the expected one", async () => {
    const { client } = harness([
      new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }),
    ]);
    await expect(
      client.getBlob("/quotations/q1/versions/1/pdf", { expectedType: "application/pdf" }),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("maps a problem response to an ApiError and reports 401 to the auth layer", async () => {
    const { client, onAuthFailure } = harness([
      problem(404, "NOT_FOUND"),
      problem(401, "SESSION_EXPIRED"),
    ]);
    await expect(
      client.getBlob("/quotations/q1/versions/1/pdf", { expectedType: "application/pdf" }),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
    expect(onAuthFailure).not.toHaveBeenCalled();
    await expect(
      client.getBlob("/quotations/q1/versions/1/pdf", { expectedType: "application/pdf" }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(onAuthFailure).toHaveBeenCalledTimes(1);
  });
});

describe("api client getFile", () => {
  const csv = "customerId,displayName\r\n";

  it("returns the body and the filename the server chose", async () => {
    const { client, calls } = harness([
      new Response(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="customers-2026-12-10.csv"',
        },
      }),
    ]);
    const file = await client.getFile("/customers/export?includeArchived=false", {
      expectedType: "text/csv",
    });
    expect(file.filename).toBe("customers-2026-12-10.csv");
    expect(await file.blob.text()).toBe(csv);
    expect(calls[0]?.url).toBe("/api/v1/customers/export?includeArchived=false");
    expect(calls[0]?.init.cache).toBe("no-store");
    expect(headers(calls[0])[CSRF_HEADER_NAME]).toBeUndefined();
    expect(headers(calls[0]).Accept).toBe("text/csv");
  });

  it("refuses a response without a safe filename rather than inventing one", async () => {
    const { client } = harness([
      new Response(csv, { status: 200, headers: { "Content-Type": "text/csv" } }),
    ]);
    await expect(
      client.getFile("/customers/export", { expectedType: "text/csv" }),
    ).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });
  });

  it("maps a 422 problem (export_too_large) to an ApiError with its field errors", async () => {
    const { client } = harness([
      problem(422, "BUSINESS_RULE_VIOLATION", {
        fieldErrors: [{ path: "", code: "export_too_large", message: "Narrow the filters." }],
      }),
    ]);
    await expect(
      client.getFile("/enquiries/export", { expectedType: "text/csv" }),
    ).rejects.toMatchObject({
      status: 422,
      fieldErrors: [expect.objectContaining({ code: "export_too_large" })],
    });
  });
});
