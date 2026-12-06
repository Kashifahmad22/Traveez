import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TotpEnrollmentStart } from "@/lib/api/auth-api";
import { ApiError } from "@/lib/api/errors";
import { authApi, setAuthFailureListener } from "@/lib/api/instance";
import {
  AuthContext,
  type AuthActions,
  type AuthContextValue,
  type RetryLogoutResult,
} from "./auth-context";
import type { AuthState, SignOutNotice } from "./auth-types";
import { ME_QUERY_KEY, ME_STALE_TIME_MS } from "./me-query";

/**
 * Internal lifecycle. The user object is NOT stored here: it lives only in the query cache under
 * ME_QUERY_KEY. Pending sign-in status lives only in this React state, so a reload always starts
 * from "booting" and discards any half-finished sign-in (see the boot rules below).
 */
type Internal =
  | { kind: "booting" }
  | { kind: "signedOut"; notice: SignOutNotice | undefined }
  | { kind: "pendingTotp" }
  | { kind: "pendingEnrollment" }
  | { kind: "signedIn" };

/**
 * How long a sign-out request may take before the UI reports it as unconfirmed. The request itself is
 * not aborted: if it later succeeds the server session is gone, which only errs on the safe side.
 */
export const LOGOUT_TIMEOUT_MS = 15_000;

/** "confirmed": the server revoked the session, or answered 401 (no valid session any more). */
type LogoutOutcome = "confirmed" | "unconfirmed";

/** setTimeout stores delays in a signed 32-bit integer; longer delays must be chained. */
const MAX_TIMEOUT_MS = 2_147_483_647;

function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient: QueryClient = useQueryClient();
  const [internal, setInternal] = useState<Internal>({ kind: "booting" });
  const internalRef = useRef<Internal>(internal);
  const bootHandledRef = useRef(false);

  const transition = useCallback((next: Internal) => {
    internalRef.current = next;
    setInternal(next);
  }, []);

  /** Ends the session locally: drop every cached response, then show the login page with a notice. */
  const expire = useCallback(
    (notice: SignOutNotice) => {
      queryClient.clear();
      transition({ kind: "signedOut", notice });
    },
    [queryClient, transition],
  );

  const endIfUnauthorized = useCallback(
    (error: unknown) => {
      if (isUnauthorized(error)) expire("expired");
    },
    [expire],
  );

  /**
   * Outcome of a 401 from /me. Runs inside the query function (not an effect), so it sees the phase
   * at the moment the request failed. During boot it decides the first phase; afterwards it ends the session.
   */
  const handleMeUnauthorized = useCallback(
    (error: ApiError) => {
      const kind = internalRef.current.kind;
      if (kind === "signedIn") {
        expire("expired");
        return;
      }
      if (kind !== "booting" || bootHandledRef.current) return;
      bootHandledRef.current = true;
      if (error.code === "TOTP_REQUIRED") {
        // A sign-in that stopped at the second factor cannot be resumed after a reload (no endpoint
        // reports the pending state). Discard it server-side, then tell the user why.
        void authApi
          .logout()
          .catch(() => undefined)
          .finally(() => {
            queryClient.clear();
            transition({ kind: "signedOut", notice: "interrupted" });
          });
        return;
      }
      transition({
        kind: "signedOut",
        notice: error.code === "SESSION_EXPIRED" ? "expired" : undefined,
      });
    },
    [expire, queryClient, transition],
  );

  const meQuery = useQuery({
    queryKey: ME_QUERY_KEY,
    queryFn: async ({ signal }) => {
      try {
        const user = await authApi.me(signal, { handles401: true });
        // A successful first /me completes the boot. The cache holds the user from here on.
        if (internalRef.current.kind === "booting") transition({ kind: "signedIn" });
        return user;
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) handleMeUnauthorized(error);
        throw error;
      }
    },
    enabled: internal.kind === "booting" || internal.kind === "signedIn",
    staleTime: ME_STALE_TIME_MS,
    refetchOnWindowFocus: true,
  });
  const meData = meQuery.data;
  const meError = meQuery.error;
  const refetchMe = meQuery.refetch;

  // Session expiry: refetch /me at the session's end time. The 401 that follows signs the user out.
  const isSignedIn = internal.kind === "signedIn";
  const expiresAt = meData?.sessionExpiresAt;
  useEffect(() => {
    if (!isSignedIn || expiresAt === undefined) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      const remaining = Date.parse(expiresAt) - Date.now();
      if (remaining > MAX_TIMEOUT_MS) {
        timer = setTimeout(arm, MAX_TIMEOUT_MS);
        return;
      }
      timer = setTimeout(
        () => {
          void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
        },
        Math.max(0, remaining),
      );
    };
    arm();
    return () => {
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [isSignedIn, expiresAt, queryClient]);

  // Any unhandled 401 while signed in ends the session (the API ended it; the UI follows).
  useEffect(() => {
    setAuthFailureListener(() => {
      if (internalRef.current.kind === "signedIn") expire("expired");
    });
    return () => setAuthFailureListener(undefined);
  }, [expire]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const result = await authApi.login({ email, password });
      switch (result.status) {
        case "AUTHENTICATED":
          queryClient.setQueryData(ME_QUERY_KEY, result.user);
          transition({ kind: "signedIn" });
          return;
        case "TOTP_REQUIRED":
          transition({ kind: "pendingTotp" });
          return;
        case "TOTP_ENROLLMENT_REQUIRED":
          transition({ kind: "pendingEnrollment" });
          return;
      }
    },
    [queryClient, transition],
  );

  const submitTotp = useCallback(
    async (code: string) => {
      try {
        await authApi.verifyTotp(code);
        const user = await authApi.me(undefined, { handles401: true });
        queryClient.setQueryData(ME_QUERY_KEY, user);
        transition({ kind: "signedIn" });
      } catch (error) {
        endIfUnauthorized(error);
        throw error;
      }
    },
    [endIfUnauthorized, queryClient, transition],
  );

  const startEnrollment = useCallback(async (): Promise<TotpEnrollmentStart> => {
    try {
      return await authApi.startEnrollment();
    } catch (error) {
      endIfUnauthorized(error);
      throw error;
    }
  }, [endIfUnauthorized]);

  const confirmEnrollment = useCallback(
    async (code: string) => {
      try {
        await authApi.confirmEnrollment(code);
        const user = await authApi.me(undefined, { handles401: true });
        queryClient.setQueryData(ME_QUERY_KEY, user);
        transition({ kind: "signedIn" });
      } catch (error) {
        endIfUnauthorized(error);
        throw error;
      }
    },
    [endIfUnauthorized, queryClient, transition],
  );

  /**
   * The single in-flight POST /auth/logout, shared by "Sign out" and "Retry sign out". While it is
   * pending (even after the UI timeout below has reported "unconfirmed"), no second request is sent.
   * `logoutPending` mirrors it for the UI, separately from whether the timeout has elapsed.
   */
  const logoutRequestRef = useRef<Promise<LogoutOutcome> | null>(null);
  const [logoutPending, setLogoutPending] = useState(false);

  /** Clears an unconfirmed-sign-out warning once the server confirms (success or 401). */
  const confirmSignedOut = useCallback(() => {
    const current = internalRef.current;
    if (current.kind === "signedOut" && current.notice === "signOutUnconfirmed") {
      transition({ kind: "signedOut", notice: "signedOut" });
    }
  }, [transition]);

  const requestServerLogout = useCallback((): Promise<LogoutOutcome> => {
    let request = logoutRequestRef.current;
    if (!request) {
      setLogoutPending(true);
      // Uses the same-origin client: the httpOnly session cookie is sent by the browser and the CSRF
      // header comes from the current cookie (or GET /auth/csrf). Nothing is stored by this code.
      const started: Promise<LogoutOutcome> = authApi.logout().then(
        () => "confirmed" as const,
        (error: unknown) =>
          isUnauthorized(error) ? ("confirmed" as const) : ("unconfirmed" as const),
      );
      request = started.finally(() => {
        if (logoutRequestRef.current === request) logoutRequestRef.current = null;
        setLogoutPending(false);
      });
      logoutRequestRef.current = request;
      // A request that outlived the UI timeout may still confirm later: clear the warning then.
      void request.then((outcome) => {
        if (outcome === "confirmed") confirmSignedOut();
      });
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<LogoutOutcome>((resolve) => {
      timer = setTimeout(() => resolve("unconfirmed"), LOGOUT_TIMEOUT_MS);
    });
    return Promise.race([request, timeout]).finally(() => clearTimeout(timer));
  }, [confirmSignedOut]);

  const logout = useCallback(async () => {
    const outcome = await requestServerLogout();
    // Local state is cleared after the first attempt whatever the outcome. Only a confirmed sign-out
    // shows the normal notice; otherwise the login page keeps a warning (see SignOutUnconfirmed).
    queryClient.clear();
    transition({
      kind: "signedOut",
      notice: outcome === "confirmed" ? "signedOut" : "signOutUnconfirmed",
    });
  }, [queryClient, requestServerLogout, transition]);

  const retryLogout = useCallback(async (): Promise<RetryLogoutResult> => {
    // Never attach to (or duplicate) a request that is still waiting for the server.
    if (logoutRequestRef.current) return "pending";
    const outcome = await requestServerLogout();
    if (outcome === "confirmed") {
      confirmSignedOut();
      return "confirmed";
    }
    // "unconfirmed" from the race is either a settled failure or the UI timeout on a live request.
    return logoutRequestRef.current ? "pending" : "unconfirmed";
  }, [confirmSignedOut, requestServerLogout]);

  const markActivated = useCallback(() => {
    transition({ kind: "signedOut", notice: "activated" });
  }, [transition]);

  const state = useMemo<AuthState>(() => {
    switch (internal.kind) {
      case "signedOut":
        return { status: "ready", phase: "signedOut", notice: internal.notice, logoutPending };
      case "pendingTotp":
        return { status: "ready", phase: "pendingTotp" };
      case "pendingEnrollment":
        return { status: "ready", phase: "pendingEnrollment" };
      case "booting":
      case "signedIn": {
        if (internal.kind === "signedIn" && meData) {
          return { status: "ready", phase: "authenticated", user: meData };
        }
        if (meError instanceof ApiError && !isUnauthorized(meError)) {
          return {
            status: "error",
            error: meError,
            retry: () => {
              void refetchMe();
            },
          };
        }
        return { status: "loading" };
      }
    }
  }, [internal, logoutPending, meData, meError, refetchMe]);

  const actions = useMemo<AuthActions>(
    () => ({
      signIn,
      submitTotp,
      startEnrollment,
      confirmEnrollment,
      logout,
      retryLogout,
      markActivated,
    }),
    [signIn, submitTotp, startEnrollment, confirmEnrollment, logout, retryLogout, markActivated],
  );

  const value = useMemo<AuthContextValue>(() => ({ state, actions }), [state, actions]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
