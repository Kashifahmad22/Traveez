import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api/errors";
import { bookingServiceMutationMessage } from "./messages";
import { useReloadServices } from "./use-service-write";

/**
 * A failed service write in plain words. A stale version (409) offers "Reload latest"; what the user typed stays
 * on screen so it can be compared and re-applied.
 */
export function ServiceWriteAlert({ error, bookingId }: { error: unknown; bookingId: string }) {
  const reload = useReloadServices(bookingId);
  if (!error) return null;
  const conflict = error instanceof ApiError && error.status === 409;
  return (
    <div
      role="alert"
      className="space-y-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-danger"
    >
      <p>{bookingServiceMutationMessage(error)}</p>
      {conflict ? (
        <Button type="button" variant="outline" size="sm" onClick={reload}>
          Reload latest
        </Button>
      ) : null}
    </div>
  );
}
