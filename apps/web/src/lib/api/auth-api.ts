import {
  type CurrentUser,
  type LoginResponse,
  currentUserSchema,
  loginResponseSchema,
  okResponseSchema,
  totpEnrollmentStartResponseSchema,
} from "@ghar/contracts";
import type { z } from "zod";
import type { ApiClient } from "./client";

export type TotpEnrollmentStart = z.output<typeof totpEnrollmentStartResponseSchema>;

/**
 * The only auth endpoints the web app calls (verified against apps/api/src/auth/auth.controller.ts).
 * Request bodies are typed from the contracts; the API validates them again.
 */
export function createAuthApi(client: ApiClient) {
  return {
    /** Public. Sets gb_session + gb_csrf in every outcome. 401 = wrong credentials (handled by the form). */
    login(body: { email: string; password: string }): Promise<LoginResponse> {
      return client.post("/auth/login", body, loginResponseSchema, {
        csrf: "none",
        handles401: true,
      });
    },
    /** Public. No session is created; the user signs in afterwards. */
    activate(body: { token: string; password: string }): Promise<{ ok: true }> {
      return client.post("/auth/activate", body, okResponseSchema, {
        csrf: "none",
        handles401: true,
      });
    },
    /** Pending session (TOTP_REQUIRED). Rotates the session and CSRF cookies on success. */
    verifyTotp(code: string): Promise<{ ok: true }> {
      return client.post("/auth/totp/verify", { code }, okResponseSchema, { handles401: true });
    },
    /** Pending session (TOTP_ENROLLMENT_REQUIRED). Returns the one-time secret; never store it. */
    startEnrollment(): Promise<TotpEnrollmentStart> {
      return client.post("/auth/totp/enroll/start", undefined, totpEnrollmentStartResponseSchema, {
        handles401: true,
      });
    },
    /** Pending session. Enables TOTP and rotates the session and CSRF cookies. */
    confirmEnrollment(code: string): Promise<{ ok: true }> {
      return client.post("/auth/totp/enroll/confirm", { code }, okResponseSchema, {
        handles401: true,
      });
    },
    /** Revokes the session server-side and clears both cookies. Allowed for pending sessions. */
    logout(): Promise<{ ok: true }> {
      return client.post("/auth/logout", undefined, okResponseSchema, { handles401: true });
    },
    /**
     * Current user for an ACTIVE session. 401 codes: UNAUTHENTICATED (no cookie), SESSION_EXPIRED,
     * TOTP_REQUIRED (a pending session exists but the second factor was never completed).
     */
    me(signal?: AbortSignal, options?: { handles401?: boolean }): Promise<CurrentUser> {
      return client.get("/me", currentUserSchema, {
        signal,
        handles401: options?.handles401 ?? false,
      });
    },
  };
}

export type AuthApi = ReturnType<typeof createAuthApi>;
