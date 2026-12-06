import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { ApiError } from "@/lib/api/errors";
import { ME_QUERY_KEY } from "@/features/auth/me-query";
import { ErrorState, errorMessageFor } from "./error-state";
import { ForbiddenState } from "./forbidden-state";
import { NotFoundState } from "./not-found-state";

export interface ApiErrorViewProps {
  error: unknown;
  onRetry?: () => void;
}

/**
 * Renders the right state for a failed data request:
 * 403 -> Forbidden (and refetch /me, since the grants may have changed);
 * 404 -> Not found or no access;
 * anything else (network, 5xx) -> error state with retry and correlation id.
 * 401 is handled globally by the auth provider and never rendered here.
 */
export function ApiErrorView({ error, onRetry }: ApiErrorViewProps) {
  const queryClient = useQueryClient();
  const isForbidden = error instanceof ApiError && error.status === 403;

  useEffect(() => {
    if (isForbidden) void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
  }, [isForbidden, queryClient]);

  if (error instanceof ApiError) {
    if (error.status === 403) return <ForbiddenState />;
    if (error.status === 404) return <NotFoundState />;
    return (
      <ErrorState
        message={errorMessageFor(error)}
        correlationId={error.correlationId}
        {...(onRetry ? { onRetry } : {})}
      />
    );
  }
  return <ErrorState {...(onRetry ? { onRetry } : {})} />;
}
