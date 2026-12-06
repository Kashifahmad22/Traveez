import { Button } from "@/components/ui/button";

/**
 * Shown after a 409 VERSION_CONFLICT, or when a review finds the access changed underneath the draft.
 * Nothing is retried automatically: the user chooses how to continue.
 */
export function ConflictPanel({
  busy,
  onReload,
  onKeepAndReview,
}: {
  busy: boolean;
  onReload: () => void;
  /** Omitted when there are no local edits to keep (for example a template apply from a dialog). */
  onKeepAndReview?: (() => void) | undefined;
}) {
  return (
    <div role="alert" className="space-y-3 rounded-md border border-danger bg-red-50 p-4">
      <p className="font-medium text-foreground">
        Someone else changed this employee&apos;s access while you were editing.
      </p>
      <p className="text-sm text-foreground">
        {onKeepAndReview
          ? "Reload the latest access to discard your edits, or keep your edits and review them again against the latest access. Nothing has been saved."
          : "Reload the latest access, then review the change again. Nothing has been saved."}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={onReload} disabled={busy}>
          Reload latest
        </Button>
        {onKeepAndReview ? (
          <Button onClick={onKeepAndReview} disabled={busy}>
            Keep my changes and review again
          </Button>
        ) : null}
      </div>
    </div>
  );
}
