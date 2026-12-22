import type { Destination } from "@ghar/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DESTINATION_TYPE_LABELS } from "@/features/destinations/labels";

export interface DestinationListProps {
  items: readonly Destination[];
  canEdit: boolean;
  onEdit: (destination: Destination) => void;
  onArchive: (destination: Destination) => void;
  onRestore: (destination: Destination) => void;
}

/** Rows in the order the server sends (by path). Archived rows offer Restore only. */
export function DestinationList({
  items,
  canEdit,
  onEdit,
  onArchive,
  onRestore,
}: DestinationListProps) {
  return (
    <ul
      aria-label="Destinations"
      className="divide-y divide-border rounded-md border border-border bg-surface"
    >
      {items.map((destination) => (
        <li key={destination.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
          <div className="min-w-0 space-y-1">
            <p className="flex flex-wrap items-center gap-2 font-medium text-foreground">
              <span>{destination.name}</span>
              {destination.archived ? <Badge tone="warning">Archived</Badge> : null}
              {destination.isDomestic ? <Badge tone="info">Domestic</Badge> : null}
            </p>
            <p className="text-sm text-muted-foreground">
              {DESTINATION_TYPE_LABELS[destination.type]}
              {destination.path !== destination.name ? ` · ${destination.path}` : ""}
            </p>
            {destination.type === "COUNTRY" ? (
              <p className="text-xs text-muted-foreground">Code {destination.countryCode}</p>
            ) : null}
            {destination.aliases.length > 0 ? (
              <p className="text-xs text-muted-foreground">
                Also known as {destination.aliases.join(", ")}
              </p>
            ) : null}
            {destination.activeChildCount > 0 ? (
              <p className="text-xs text-muted-foreground">
                {destination.activeChildCount} active{" "}
                {destination.activeChildCount === 1 ? "place" : "places"} inside
              </p>
            ) : null}
          </div>
          {canEdit ? (
            <div className="flex flex-wrap gap-2">
              {destination.archived ? null : (
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`Edit ${destination.name}`}
                  onClick={() => onEdit(destination)}
                >
                  Edit
                </Button>
              )}
              {destination.archived ? (
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`Restore ${destination.name}`}
                  onClick={() => onRestore(destination)}
                >
                  Restore
                </Button>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`Archive ${destination.name}`}
                  onClick={() => onArchive(destination)}
                >
                  Archive
                </Button>
              )}
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
