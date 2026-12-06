import { Component, type ReactNode } from "react";
import { Outlet, useRouteError } from "react-router";
import { ErrorState, errorMessageFor } from "@/components/states/error-state";
import { LoadingState } from "@/components/states/loading-state";
import { useAuth } from "@/features/auth/use-auth";
import { ApiError } from "@/lib/api/errors";

/**
 * Top of the route tree. While the session is being checked, shows a loading state for every URL.
 * A failed boot (network or 5xx, not 401) shows the error state with Retry, never the login page.
 */
export function AppRoot() {
  const { state } = useAuth();
  if (state.status === "loading") return <LoadingState label="Checking your session" />;
  if (state.status === "error") {
    return (
      <div className="min-h-screen">
        <ErrorState
          message={errorMessageFor(state.error)}
          correlationId={state.error.correlationId}
          onRetry={state.retry}
        />
      </div>
    );
  }
  return <Outlet />;
}

/** Route-level errors (thrown while rendering a route). Shows a plain error state. */
export function RootErrorBoundary() {
  const error = useRouteError();
  const correlationId = error instanceof ApiError ? error.correlationId : undefined;
  return (
    <div className="min-h-screen">
      <ErrorState correlationId={correlationId} onRetry={() => window.location.reload()} />
    </div>
  );
}

interface ContainerState {
  failed: boolean;
}

/**
 * Catches render errors that escape the router (for example in the providers). Same visible state as
 * RootErrorBoundary, so there is one error UI.
 */
export class AppErrorBoundary extends Component<{ children: ReactNode }, ContainerState> {
  override state: ContainerState = { failed: false };

  static getDerivedStateFromError(): ContainerState {
    return { failed: true };
  }

  override render() {
    if (this.state.failed) return <ErrorState onRetry={() => window.location.reload()} />;
    return this.props.children;
  }
}
