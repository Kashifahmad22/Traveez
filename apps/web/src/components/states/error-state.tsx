import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api/errors";

export interface ErrorStateProps {
  /** Shown to the user. Defaults to the generic copy. */
  message?: string;
  /** Correlation id for support, when the failure came from the API. */
  correlationId?: string | undefined;
  onRetry?: () => void;
}

export const GENERIC_ERROR_MESSAGE = "Something went wrong.";

export function ErrorState({
  message = GENERIC_ERROR_MESSAGE,
  correlationId,
  onRetry,
}: ErrorStateProps) {
  return (
    <div role="alert" className="mx-auto max-w-md space-y-3 p-6 text-center">
      <h2 className="text-lg font-semibold">{message}</h2>
      {correlationId ? (
        <p className="text-xs text-muted-foreground">Reference: {correlationId}</p>
      ) : null}
      {onRetry ? <Button onClick={onRetry}>Retry</Button> : null}
    </div>
  );
}

/** Maps an unknown failure to ErrorState copy. Network failures keep the API's own message. */
export function errorMessageFor(error: unknown): string {
  if (error instanceof ApiError && error.status === 0) return error.message;
  return GENERIC_ERROR_MESSAGE;
}
