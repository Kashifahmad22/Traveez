import { Button } from "@/components/ui/button";

/**
 * Shown after a 409. The user's edits stay on screen, unsaved. "Reload latest" is the only way to take the
 * saved version, and it discards those edits, so the notice says so plainly.
 */
export function ConflictNotice({
  onReload,
  busy = false,
  subject = "option",
}: {
  onReload: () => void;
  busy?: boolean;
  /** The record the notice is about: "option" for itineraries, "template" for ENG-3 templates. */
  subject?: string | undefined;
}) {
  return (
    <div role="alert" className="space-y-2 rounded-md border border-warning bg-warning/10 p-4">
      <p className="text-sm font-medium text-foreground">
        Someone else saved changes to this {subject} while you were editing.
      </p>
      <p className="text-sm text-foreground">
        Your edits are still on this screen, but they are not saved. Reload latest discards your
        edits and loads the saved version.
      </p>
      <Button type="button" variant="outline" disabled={busy} onClick={onReload}>
        Reload latest (discard my edits)
      </Button>
    </div>
  );
}
