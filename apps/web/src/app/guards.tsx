import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
import { LoadingState } from "@/components/states/loading-state";
import {
  homePathFor,
  readReturnPath,
  safeReturnPath,
  type AuthPhase,
} from "@/features/auth/auth-types";
import { useAuth } from "@/features/auth/use-auth";

/**
 * Lets a route render only for the listed auth phases. Other phases are redirected to their own page:
 * signed out -> /login, pending TOTP -> /login/verify, pending enrolment -> /login/enroll,
 * authenticated -> the return path (or "/") when they open a sign-in page. Pending users never reach
 * the shell. The intended path travels in router state only, never in storage.
 */
export function RequirePhase({ allow, children }: { allow: AuthPhase[]; children: ReactNode }) {
  const { state } = useAuth();
  const location = useLocation();

  if (state.status === "loading" || state.status === "error") {
    return <LoadingState label="Loading" />;
  }
  if (allow.includes(state.phase)) return <>{children}</>;

  if (state.phase === "authenticated") {
    const target = readReturnPath(location.state) ?? "/";
    return <Navigate to={target} replace />;
  }
  const from =
    readReturnPath(location.state) ?? safeReturnPath(`${location.pathname}${location.search}`);
  return <Navigate to={homePathFor(state.phase)} replace state={{ from }} />;
}
