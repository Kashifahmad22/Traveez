import type { SelectedItem, SelectionKind } from "./selection-state";

/** What a selection panel needs from the page: what is chosen, and what the user did. */
export interface SelectionPanelProps {
  selection: readonly SelectedItem[];
  onDetails: (kind: SelectionKind, id: string) => void;
  onSelect: (item: SelectedItem) => void;
  onRemove: (kind: SelectionKind, id: string) => void;
}
