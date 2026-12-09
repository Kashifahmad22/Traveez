import { useReducer, useState } from "react";
import { Tabs, type TabDef } from "@/components/ui/tabs";
import { HotelSelectionPanel } from "./hotel-selection-panel";
import { SelectedPanel } from "./selected-panel";
import { SelectionDetailDialog } from "./selection-detail-dialog";
import { VehicleSelectionPanel } from "./vehicle-selection-panel";
import {
  isSelected,
  selectionReducer,
  type SelectedItem,
  type SelectionKind,
} from "./selection-state";

export const CATALOG_SELECTION_PATH = "/trips/catalog-selection";

type TabId = "hotels" | "vehicles";

const TABS: readonly TabDef<TabId>[] = [
  { id: "hotels", label: "Hotels" },
  { id: "vehicles", label: "Vehicles" },
];

/**
 * Hotel and vehicle picker for itinerary building (ENG-1). Reads only the cost-free selection projection,
 * so no supplier name, contact or cost appears anywhere on this screen. Picks are kept in React state and
 * are lost on reload; attaching them to an itinerary comes with the itinerary builder.
 */
export function CatalogSelectionPage() {
  const [tab, setTab] = useState<TabId>("hotels");
  const [selection, dispatch] = useReducer(selectionReducer, []);
  const [details, setDetails] = useState<{ kind: SelectionKind; id: string } | undefined>();

  const onSelect = (item: SelectedItem) => dispatch({ type: "add", item });
  const onRemove = (kind: SelectionKind, id: string) => dispatch({ type: "remove", kind, id });
  const panelProps = {
    selection,
    onSelect,
    onRemove,
    onDetails: (kind: SelectionKind, id: string) => setDetails({ kind, id }),
  };

  return (
    <section className="max-w-6xl space-y-6" aria-labelledby="catalog-selection-heading">
      <div className="space-y-1">
        <h1 id="catalog-selection-heading" className="text-2xl font-semibold text-foreground">
          Hotel and vehicle picker
        </h1>
        <p className="text-sm text-muted-foreground">
          Find the hotels and vehicles that fit an itinerary, then select them.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0">
          <Tabs
            idPrefix="catalog-selection"
            label="Hotels or vehicles"
            tabs={TABS}
            value={tab}
            onValueChange={setTab}
          >
            {tab === "hotels" ? (
              <HotelSelectionPanel {...panelProps} />
            ) : (
              <VehicleSelectionPanel {...panelProps} />
            )}
          </Tabs>
        </div>
        <aside className="lg:sticky lg:top-4 lg:self-start">
          <SelectedPanel items={selection} onRemove={onRemove} />
        </aside>
      </div>

      {details ? (
        <SelectionDetailDialog
          kind={details.kind}
          id={details.id}
          selected={isSelected(selection, details.kind, details.id)}
          onClose={() => setDetails(undefined)}
          onSelect={onSelect}
          onRemove={onRemove}
        />
      ) : null}
    </section>
  );
}
