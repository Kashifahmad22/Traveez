import { Button } from "@/components/ui/button";

export type ConflictKind = "edit" | "template" | "copy";

const WHAT_FAILED: Record<ConflictKind, string> = {
  edit: "Your changes were not saved.",
  template: "The template was not applied.",
  copy: "The access was not copied.",
};

/**
 * Shown after a 409 VERSION_CONFLICT, or when a server preview finds that the access changed after it
 * was loaded. Nothing is retried automatically: the user chooses how to continue, and every path ends in
 * a new server preview before anything is saved.
 */
export function ConflictPanel({
  kind,
  busy,
  hasEdits,
  onReload,
  onKeepAndReview,
}: {
  kind: ConflictKind;
  busy: boolean;
  /** Unsaved grid edits exist. "Reload latest" then discards them, so the text says so. */
  hasEdits: boolean;
  onReload: () => void;
  /** Offered only when there are unsaved grid edits to keep. */
  onKeepAndReview?: (() => void) | undefined;
}) {
  const next =
    kind === "template"
      ? "Reload the latest access, then apply the template again. It will be previewed against the latest access before anything is saved."
      : kind === "copy"
        ? "Reload the latest access, then copy again. It will be previewed against the latest access before anything is saved."
        : "Reload the latest access, then review your change again.";
  return (
    <div role="alert" className="space-y-3 rounded-md border border-danger bg-red-50 p-4">
      <p className="font-medium text-foreground">
        Someone else changed this employee&apos;s access. {WHAT_FAILED[kind]}
      </p>
      <p className="text-sm text-foreground">{next}</p>
      {hasEdits ? (
        <p className="text-sm text-foreground">
          You have unsaved edits. &quot;Reload latest&quot; discards them;
          {onKeepAndReview
            ? ' "Keep my changes and review again" re-applies them to the latest access and asks for a new review.'
            : " save or copy them first if you need them."}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={onReload} disabled={busy}>
          {busy ? "Loading..." : "Reload latest"}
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
