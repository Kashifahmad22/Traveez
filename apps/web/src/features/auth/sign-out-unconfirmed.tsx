import { useState } from "react";
import { Button } from "@/components/ui/button";
import { NOTICE_TEXT } from "./auth-types";
import { useAuth } from "./use-auth";

export const PENDING_LOGOUT_TEXT =
  "Your sign-out request is still being processed by the server. You can retry once it finishes.";
export const STILL_UNCONFIRMED_TEXT = "Still not confirmed. Check your connection and try again.";

/**
 * Shown on the login page after a sign-out the server did not confirm. The local state is already
 * cleared, but the browser may still hold the httpOnly session cookie and the server session may still
 * be valid, so this stays until the server confirms (success or 401). It never says "signed out
 * securely".
 *
 * Two states, driven by `logoutPending` from the auth provider:
 * - a logout request is still waiting for the server (e.g. it outlived the 15 s UI timeout): say so
 *   and offer no retry, because a click could only wait for that same request;
 * - no request is in flight: "Retry sign out" sends a new POST /auth/logout.
 */
export function SignOutUnconfirmed() {
  const { state, actions } = useAuth();
  const pending = state.status === "ready" && state.phase === "signedOut" && state.logoutPending;
  const [failedAgain, setFailedAgain] = useState(false);

  async function retry() {
    if (pending) return;
    setFailedAgain(false);
    const result = await actions.retryLogout();
    // "confirmed": the provider swaps this warning for the normal notice and this unmounts.
    // "pending": the request outlived the UI timeout; the pending message is shown instead.
    if (result === "unconfirmed") setFailedAgain(true);
  }

  return (
    <div
      role="alert"
      aria-labelledby="sign-out-unconfirmed-title"
      className="space-y-3 rounded-md border-2 border-danger bg-surface p-3"
    >
      <p id="sign-out-unconfirmed-title" className="text-sm font-semibold text-danger">
        Sign-out not confirmed
      </p>
      <p className="text-sm text-foreground">{NOTICE_TEXT.signOutUnconfirmed}</p>
      {pending ? (
        <p className="text-sm font-medium text-foreground" aria-live="polite">
          {PENDING_LOGOUT_TEXT}
        </p>
      ) : failedAgain ? (
        <p className="text-sm font-medium text-danger">{STILL_UNCONFIRMED_TEXT}</p>
      ) : null}
      {pending ? (
        <Button type="button" variant="outline" disabled aria-busy>
          Waiting for the server…
        </Button>
      ) : (
        <Button type="button" variant="outline" onClick={() => void retry()}>
          Retry sign out
        </Button>
      )}
    </div>
  );
}
