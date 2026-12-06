import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDateTime } from "@/lib/format-date";

export interface OneTimeLinkProps {
  url: string;
  expiresAt: string;
  /** Clears the link from the parent's state. Used where there is no dialog to close. */
  onDismiss?: () => void;
}

/**
 * Shows an activation link the API returned once. Nothing here is persisted: the value lives only
 * in the parent component's state and disappears when that component unmounts.
 */
export function OneTimeLink({ url, expiresAt, onDismiss }: OneTimeLinkProps) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  return (
    <div className="space-y-3 rounded-md border border-accent/40 bg-muted p-3">
      <p className="text-sm text-foreground">
        Share this link with the employee privately. It is shown only once and expires on{" "}
        {formatDateTime(expiresAt)}.
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          readOnly
          aria-label="Activation link"
          value={url}
          onFocus={(event) => event.currentTarget.select()}
          className="font-mono text-xs"
        />
        <Button type="button" variant="outline" onClick={() => void copy()}>
          Copy link
        </Button>
        {onDismiss ? (
          <Button type="button" variant="ghost" onClick={onDismiss}>
            Hide link
          </Button>
        ) : null}
      </div>
      <p role="status" className="min-h-5 text-sm text-muted-foreground">
        {copyState === "copied" ? "Link copied." : null}
        {copyState === "failed" ? "Copy failed. Select the link and copy it." : null}
      </p>
    </div>
  );
}
