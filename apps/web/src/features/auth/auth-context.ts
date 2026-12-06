import type { TotpEnrollmentStart } from "@/lib/api/auth-api";
import { createContext } from "react";
import type { AuthState } from "./auth-types";

export type RetryLogoutResult = "confirmed" | "unconfirmed" | "pending";

export interface AuthActions {
  /** Password step. Throws ApiError on failure; the form shows the message. */
  signIn(email: string, password: string): Promise<void>;
  /** Second factor during sign-in. A 401 ends the pending session (state becomes signedOut). */
  submitTotp(code: string): Promise<void>;
  /** Only from an explicit user click. Each call replaces the previous pending secret. */
  startEnrollment(): Promise<TotpEnrollmentStart>;
  /** Completes enrolment and signs in. */
  confirmEnrollment(code: string): Promise<void>;
  /**
   * Asks the server to revoke the session, then clears all client auth state. If the server does not
   * confirm (network error, timeout, 5xx), the state is signedOut with notice "signOutUnconfirmed".
   */
  logout(): Promise<void>;
  /**
   * Sends a NEW POST /auth/logout after an unconfirmed sign-out, but only when no earlier logout
   * request is still pending. "confirmed" (success or 401) also clears the warning; "unconfirmed"
   * means the new request failed; "pending" means a request is still waiting for the server (either
   * one already running, in which case nothing was sent, or this one outlived the UI timeout).
   */
  retryLogout(): Promise<RetryLogoutResult>;
  /** Called after a successful activation: the user must sign in afterwards. */
  markActivated(): void;
}

export interface AuthContextValue {
  state: AuthState;
  actions: AuthActions;
}

export const AuthContext = createContext<AuthContextValue | undefined>(undefined);
