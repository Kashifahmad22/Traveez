import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api/errors";
import { quotationMutationMessage } from "../messages";
import { useReloadQuotation } from "./use-quotation-write";

/**
 * A failed write, in plain words. A stale version (409) offers "Reload latest"; the caller's edits stay on
 * screen, so the user can compare and re-apply them.
 */
export function MutationAlert({ error, quotationId }: { error: unknown; quotationId: string }) {
  const reload = useReloadQuotation(quotationId);
  if (!error) return null;
  const conflict = error instanceof ApiError && error.status === 409;
  return (
    <div
      role="alert"
      className="space-y-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-danger"
    >
      <p>{quotationMutationMessage(error)}</p>
      {conflict ? (
        <Button type="button" variant="outline" size="sm" onClick={reload}>
          Reload latest
        </Button>
      ) : null}
    </div>
  );
}
