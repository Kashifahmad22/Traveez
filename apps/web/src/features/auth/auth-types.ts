import type { CurrentUser } from "@ghar/contracts";
import type { ApiError } from "@/lib/api/errors";

/** Why the user is signed out. Shown as a notice on the login page, then cleared. */
export type SignOutNotice =
  "expired" | "interrupted" | "signedOut" | "signOutUnconfirmed" | "activated";

export type AuthPhase = "signedOut" | "pendingTotp" | "pendingEnrollment" | "authenticated";

export const NOTICE_TEXT: Record<SignOutNotice, string> = {
  expired: "Your session has ended. Please sign in again.",
  interrupted: "Your sign-in was interrupted. Please sign in again.",
  signedOut: "You have been signed out.",
  signOutUnconfirmed:
    "The server did not confirm that your session ended, so it may still be active. Retry sign out. If this keeps failing on a shared computer, close every browser window.",
  activated: "Your account is active. Sign in to continue.",
};

export type AuthState =
  | { status: "loading" }
  | { status: "error"; error: ApiError; retry: () => void }
  | {
      status: "ready";
      phase: "signedOut";
      notice: SignOutNotice | undefined;
      /**
       * True while a POST /auth/logout is still waiting for the server, including after the UI's
       * timeout has reported it as unconfirmed. No new logout request can start while it is true.
       */
      logoutPending: boolean;
    }
  | { status: "ready"; phase: "pendingTotp" }
  | { status: "ready"; phase: "pendingEnrollment" }
  | { status: "ready"; phase: "authenticated"; user: CurrentUser };

export function homePathFor(phase: Exclude<AuthPhase, "authenticated">): string {
  switch (phase) {
    case "signedOut":
      return "/login";
    case "pendingTotp":
      return "/login/verify";
    case "pendingEnrollment":
      return "/login/enroll";
  }
}

/**
 * A redirect target we are willing to return to after sign-in. Only same-origin paths inside the app,
 * never the auth pages themselves. Anything else falls back to "/".
 */
export function safeReturnPath(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return undefined;
  const pathname = value.split(/[?#]/)[0] ?? "";
  if (pathname === "/login" || pathname.startsWith("/login/") || pathname === "/activate") {
    return undefined;
  }
  return value;
}

/** Reads the intended path kept in router state by a guard redirect. */
export function readReturnPath(state: unknown): string | undefined {
  if (typeof state !== "object" || state === null || !("from" in state)) return undefined;
  const from = (state as { from: unknown }).from;
  return safeReturnPath(typeof from === "string" ? from : undefined);
}
