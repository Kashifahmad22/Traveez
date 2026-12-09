import type { QuotationDetail } from "@ghar/contracts";
import { formatDateTime } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { StateBadge } from "./version-view";

type VersionRef = QuotationDetail["versions"][number];

export interface VersionHistoryProps {
  versions: VersionRef[];
  /** The version on screen. */
  selectedNo: number;
  newestNo: number;
  onSelect: (versionNo: number) => void;
}

/** All versions, newest first. The newest is the current one; older versions are read-only. */
export function VersionHistory({ versions, selectedNo, newestNo, onSelect }: VersionHistoryProps) {
  const ordered = [...versions].sort((a, b) => b.versionNo - a.versionNo);
  return (
    <section aria-labelledby="version-history-heading" className="space-y-3">
      <h2 id="version-history-heading" className="text-lg font-semibold text-foreground">
        Versions
      </h2>
      <ul className="grid gap-2">
        {ordered.map((version) => {
          const selected = version.versionNo === selectedNo;
          return (
            <li key={version.versionNo}>
              <button
                type="button"
                aria-pressed={selected}
                onClick={() => onSelect(version.versionNo)}
                className={cn(
                  "flex w-full flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-left text-sm focus-visible:outline-2 focus-visible:outline-ring",
                  selected ? "border-accent bg-muted" : "border-border bg-surface hover:bg-muted",
                )}
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-foreground">
                    Version {version.versionNo}
                    {version.versionNo === newestNo ? " (current)" : ""}
                  </span>
                  <StateBadge state={version.state} />
                </span>
                <span className="text-muted-foreground">
                  Created {formatDateTime(version.createdAt)}
                  {version.finalizedAt ? ` · Finalised ${formatDateTime(version.finalizedAt)}` : ""}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
