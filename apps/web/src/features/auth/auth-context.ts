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
  /** Revokes the session server-side (best effort) and clears all client auth state. */
  logout(): Promise<void>;
  /** Called after a successful activation: the user must sign in afterwards. */
  markActivated(): void;
}

export interface AuthContextValue {
  state: AuthState;
  actions: AuthActions;
}

export const AuthContext = createContext<AuthContextValue | undefined>(undefined);
