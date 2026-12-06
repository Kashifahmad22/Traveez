import { useState } from "react";
import { Button } from "@/components/ui/button";
import { NOTICE_TEXT } from "./auth-types";
import { useAuth } from "./use-auth";

/**
 * Shown on the login page after a sign-out the server did not confirm. The local state is already
 * cleared, but the browser may still hold the httpOnly session cookie and the server session may still
 * be valid, so this stays until a retry is confirmed (success or 401). It never says "signed out
 * securely".
 */
export function SignOutUnconfirmed() {
  const { actions } = useAuth();
  const [retrying, setRetrying] = useState(false);
  const [failedAgain, setFailedAgain] = useState(false);

  async function retry() {
    if (retrying) return;
    setRetrying(true);
    setFailedAgain(false);
    const confirmed = await actions.retryLogout();
    // On success the provider replaces this notice with the normal signed-out notice and this
    // component unmounts; only the failure path needs local state.
    if (!confirmed) {
      setFailedAgain(true);
      setRetrying(false);
    }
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
      {failedAgain ? (
        <p className="text-sm font-medium text-danger">
          Still not confirmed. Check your connection and try again.
        </p>
      ) : null}
      <Button
        type="button"
        variant="outline"
        disabled={retrying}
        aria-busy={retrying || undefined}
        onClick={() => void retry()}
      >
        {retrying ? "Retrying sign out…" : "Retry sign out"}
      </Button>
    </div>
  );
}
