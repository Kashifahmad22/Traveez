import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { SelectedItem, SelectionKind } from "./selection-state";

export const SELECTED_NOTE =
  "Attaching these to an itinerary comes with the itinerary builder. Nothing is saved to an itinerary yet.";

/** The items chosen on this screen, with Remove. Plain text only: no supplier or cost data exists here. */
export function SelectedPanel({
  items,
  onRemove,
}: {
  items: readonly SelectedItem[];
  onRemove: (kind: SelectionKind, id: string) => void;
}) {
  return (
    <section
      aria-labelledby="selected-for-itinerary-heading"
      className="space-y-3 rounded-md border border-border bg-surface p-4"
    >
      <h2 id="selected-for-itinerary-heading" className="text-base font-semibold text-foreground">
        Selected for itinerary
      </h2>
      <p className="text-xs text-muted-foreground">{SELECTED_NOTE}</p>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing selected yet.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => (
            <li
              key={`${item.kind}-${item.id}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-2"
            >
              <span className="text-sm">
                <span className="font-medium text-foreground">{item.name}</span>{" "}
                <Badge>{item.kind === "hotel" ? "Hotel" : "Vehicle"}</Badge>
                <span className="block text-xs text-muted-foreground">{item.place}</span>
              </span>
              <Button
                variant="outline"
                size="sm"
                aria-label={`Remove ${item.name}`}
                onClick={() => onRemove(item.kind, item.id)}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
