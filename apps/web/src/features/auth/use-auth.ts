import type { CurrentUser } from "@ghar/contracts";
import { useContext } from "react";
import { AuthContext, type AuthContextValue } from "./auth-context";

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (value === undefined) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}

/** For components rendered only inside the authenticated shell. Throws otherwise (a wiring bug). */
export function useAuthenticatedUser(): CurrentUser {
  const { state } = useAuth();
  if (state.status === "ready" && state.phase === "authenticated") return state.user;
  throw new Error("useAuthenticatedUser was called outside the authenticated shell");
}
