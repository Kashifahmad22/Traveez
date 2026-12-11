import { CSRF_HEADER_NAME, csrfTokenResponseSchema } from "@ghar/contracts";
import type { z } from "zod";
import { readCsrfCookie } from "./csrf";
import { ApiError, apiErrorFromResponse } from "./errors";
import { filenameFromContentDisposition } from "./content-disposition";

/**
 * Typed API client. Security properties (FE-001 orchestrator review):
 * - Same-origin only: the base URL must be a path such as "/api/v1". Cookies are sent with
 *   `credentials: "same-origin"`, so they can never be attached to another origin.
 * - The session cookie is httpOnly; this code never sees it. The CSRF cookie is read per request.
 * - Unsafe methods carry `x-csrf-token`. If the CSRF cookie is missing (for example after the
 *   browser dropped it), the client asks `GET /auth/csrf` once for a fresh token bound to the session.
 * - Responses are validated with the contract's Zod schema; anything else becomes an ApiError.
 * - Responses are never cached by the browser (`cache: "no-store"`).
 * - Every 401 is reported to the auth layer through `onAuthFailure`, except on requests that handle
 *   401 themselves (login: wrong password; TOTP/enrolment steps: expired pending session).
 */

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

const UNSAFE: ReadonlySet<HttpMethod> = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export interface RequestOptions<S extends z.ZodType> {
  method?: HttpMethod;
  body?: unknown;
  /** Contract schema for a successful response body. */
  schema: S;
  signal?: AbortSignal | undefined;
  /**
   * "auto" (default): unsafe methods send the CSRF header, fetching a token if needed.
   * "none": public endpoints that run before a session exists (login, activate).
   */
  csrf?: "auto" | "none";
  /** True when the caller handles 401 itself; the global auth-failure handler is not called. */
  handles401?: boolean;
}

export interface ApiClient {
  request<S extends z.ZodType>(path: string, options: RequestOptions<S>): Promise<z.output<S>>;
  get<S extends z.ZodType>(
    path: string,
    schema: S,
    options?: Omit<RequestOptions<S>, "schema" | "method" | "body">,
  ): Promise<z.output<S>>;
  post<S extends z.ZodType>(
    path: string,
    body: unknown,
    schema: S,
    options?: Omit<RequestOptions<S>, "schema" | "method" | "body">,
  ): Promise<z.output<S>>;
  /**
   * GET a binary body (for example a stored PDF). The response must carry `expectedType` when given;
   * anything else is an INVALID_RESPONSE. Same credentials, no-store and error handling as JSON.
   */
  getBlob(path: string, options: BlobRequestOptions): Promise<Blob>;
  /**
   * GET a binary download whose name the server chooses (Content-Disposition). Same checks as
   * getBlob; a missing or unsafe filename is an INVALID_RESPONSE, so nothing is saved under a made-up name.
   */
  getFile(path: string, options: BlobRequestOptions): Promise<DownloadedFile>;
}

export interface DownloadedFile {
  blob: Blob;
  filename: string;
}

export interface BlobRequestOptions {
  /** The Content-Type the body must have, for example "application/pdf". */
  expectedType: string;
  signal?: AbortSignal | undefined;
  /** True when the caller handles 401 itself; the global auth-failure handler is not called. */
  handles401?: boolean;
}

export interface ApiClientConfig {
  baseUrl: string;
  fetch?: typeof fetch;
  /** Called with every 401 not handled by the caller. Set by the auth provider. */
  onAuthFailure?: (error: ApiError) => void;
  /** Returns the CSRF cookie value. Overridable in tests. */
  readCsrf?: () => string | undefined;
}

export const DEFAULT_API_BASE_URL = "/api/v1";

/** Accepts only a same-origin absolute path ("/api/v1"); rejects full URLs and protocol-relative "//host". */
export function resolveApiBaseUrl(configured: string | undefined): string {
  const value = (configured ?? "").trim() || DEFAULT_API_BASE_URL;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    throw new Error(
      `VITE_API_BASE_URL must be a same-origin path such as "/api/v1" (got "${value}"). ` +
        "The session and CSRF cookies only work when the web app and the API share an origin.",
    );
  }
  return value.replace(/\/+$/, "");
}

export function createApiClient(config: ApiClientConfig): ApiClient {
  const baseUrl = resolveApiBaseUrl(config.baseUrl);
  const doFetch = config.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const readCsrf = config.readCsrf ?? (() => readCsrfCookie());

  function url(path: string): string {
    if (!path.startsWith("/") || path.startsWith("//")) {
      throw new Error(`API path must start with a single "/" (got "${path}")`);
    }
    return `${baseUrl}${path}`;
  }

  async function send(
    method: HttpMethod,
    path: string,
    body: unknown,
    csrfToken: string | undefined,
    signal: AbortSignal | undefined,
    accept = "application/json",
  ): Promise<Response> {
    const headers: Record<string, string> = { Accept: accept };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (csrfToken !== undefined) headers[CSRF_HEADER_NAME] = csrfToken;
    const target = url(path);
    try {
      return await doFetch(target, {
        method,
        headers,
        credentials: "same-origin",
        cache: "no-store",
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new ApiError({
        status: 0,
        code: "NETWORK_ERROR",
        message: "Cannot reach the server. Check your connection and try again.",
      });
    }
  }

  async function fail(res: Response, handles401: boolean): Promise<never> {
    const error = await apiErrorFromResponse(res);
    if (error.status === 401 && !handles401) config.onAuthFailure?.(error);
    throw error;
  }

  /** Fresh token from GET /auth/csrf (also re-sets the cookie). Allowed for pending sessions too. */
  async function fetchCsrfToken(signal: AbortSignal | undefined, handles401: boolean) {
    const res = await send("GET", "/auth/csrf", undefined, undefined, signal);
    if (!res.ok) return fail(res, handles401);
    const parsed = csrfTokenResponseSchema.safeParse(await res.json().catch(() => undefined));
    if (!parsed.success) {
      throw new ApiError({
        status: res.status,
        code: "INVALID_RESPONSE",
        message: "Bad CSRF response",
      });
    }
    return parsed.data.csrfToken;
  }

  async function request<S extends z.ZodType>(
    path: string,
    options: RequestOptions<S>,
  ): Promise<z.output<S>> {
    const method = options.method ?? "GET";
    const handles401 = options.handles401 ?? false;
    let csrfToken: string | undefined;
    if (UNSAFE.has(method) && (options.csrf ?? "auto") === "auto") {
      csrfToken = readCsrf() ?? (await fetchCsrfToken(options.signal, handles401));
    }
    const res = await send(method, path, options.body, csrfToken, options.signal);
    if (!res.ok) return fail(res, handles401);
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      json = undefined;
    }
    const parsed = options.schema.safeParse(json);
    if (!parsed.success) {
      throw new ApiError({
        status: res.status,
        code: "INVALID_RESPONSE",
        message: "The server sent an unexpected response.",
        correlationId: res.headers.get("x-request-id") ?? undefined,
      });
    }
    return parsed.data;
  }

  async function getFile(path: string, options: BlobRequestOptions): Promise<DownloadedFile> {
    const res = await send("GET", path, undefined, undefined, options.signal, options.expectedType);
    if (!res.ok) return fail(res, options.handles401 ?? false);
    const type = (res.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
    const filename = filenameFromContentDisposition(res.headers.get("content-disposition"));
    if (type !== options.expectedType.toLowerCase() || filename === undefined) {
      throw new ApiError({
        status: res.status,
        code: "INVALID_RESPONSE",
        message: "The server sent an unexpected response.",
        correlationId: res.headers.get("x-request-id") ?? undefined,
      });
    }
    return { blob: await res.blob(), filename };
  }

  async function getBlob(path: string, options: BlobRequestOptions): Promise<Blob> {
    const res = await send("GET", path, undefined, undefined, options.signal, options.expectedType);
    if (!res.ok) return fail(res, options.handles401 ?? false);
    const type = (res.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
    if (type !== options.expectedType.toLowerCase()) {
      throw new ApiError({
        status: res.status,
        code: "INVALID_RESPONSE",
        message: "The server sent an unexpected response.",
        correlationId: res.headers.get("x-request-id") ?? undefined,
      });
    }
    return res.blob();
  }

  return {
    request,
    getBlob,
    getFile,
    get: (path, schema, options) => request(path, { ...options, schema, method: "GET" }),
    post: (path, body, schema, options) =>
      request(path, { ...options, schema, method: "POST", body }),
  };
}
