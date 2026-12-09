import { useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { HotelSelectionPanel } from "@/features/catalog/selection/hotel-selection-panel";
import { SelectionDetailDialog } from "@/features/catalog/selection/selection-detail-dialog";
import type { SelectedItem, SelectionKind } from "@/features/catalog/selection/selection-state";
import { VehicleSelectionPanel } from "@/features/catalog/selection/vehicle-selection-panel";

export interface ItemPickerDialogProps {
  kind: Extract<SelectionKind, "hotel" | "vehicle">;
  onPick: (item: SelectedItem) => void;
  onClose: () => void;
}

const COPY = {
  hotel: {
    title: "Choose a hotel",
    description: "Only active hotels are listed. Pick one to add it to this day.",
  },
  vehicle: {
    title: "Choose a vehicle",
    description: "Only active vehicles are listed. Pick one to add it to this day.",
  },
} as const;

/**
 * Hotel or vehicle picker for the day plan. It reuses the ENG-1 selection panels, which read only the cost-free
 * selection endpoints (/catalog/selection/*), so no management or supplier request is made from here.
 */
export function ItemPickerDialog({ kind, onPick, onClose }: ItemPickerDialogProps) {
  const [detailId, setDetailId] = useState<string | undefined>();
  const copy = COPY[kind];

  if (detailId !== undefined) {
    return (
      <SelectionDetailDialog
        kind={kind}
        id={detailId}
        selected={false}
        onClose={() => setDetailId(undefined)}
        onSelect={(item) => onPick(item)}
        onRemove={() => undefined}
      />
    );
  }

  const panelProps = {
    selection: [] as readonly SelectedItem[],
    onDetails: (_kind: SelectionKind, id: string) => setDetailId(id),
    onSelect: (item: SelectedItem) => onPick(item),
    onRemove: () => undefined,
  };

  return (
    <Dialog open onClose={onClose} size="lg" title={copy.title} description={copy.description}>
      {kind === "hotel" ? (
        <HotelSelectionPanel {...panelProps} />
      ) : (
        <VehicleSelectionPanel {...panelProps} />
      )}
    </Dialog>
  );
}
