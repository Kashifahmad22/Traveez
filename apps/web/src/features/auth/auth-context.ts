import type { TotpEnrollmentStart } from "@/lib/api/auth-api";
import { createContext } from "react";
import type { AuthState } from "./auth-types";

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
   * Sends POST /auth/logout again after an unconfirmed sign-out. Resolves true when the server
   * confirmed (success or 401), which also clears the warning; false when it is still unconfirmed.
   * Never sends a second request while one is in flight.
   */
  retryLogout(): Promise<boolean>;
  /** Called after a successful activation: the user must sign in afterwards. */
  markActivated(): void;
}

export interface AuthContextValue {
  state: AuthState;
  actions: AuthActions;
}

export const AuthContext = createContext<AuthContextValue | undefined>(undefined);
