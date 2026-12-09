/**
 * What the sales person has picked on this screen. It lives in React state only (never browser storage);
 * the itinerary builder will store it later. Each item keeps only what the selection projection gives:
 * no supplier identity, no contacts, no costs.
 */
export type SelectionKind = "hotel" | "vehicle";

export interface SelectedItem {
  kind: SelectionKind;
  id: string;
  name: string;
  /** City for a hotel, base city for a vehicle. */
  place: string;
}

export type SelectionAction =
  { type: "add"; item: SelectedItem } | { type: "remove"; kind: SelectionKind; id: string };

export function selectionReducer(
  items: readonly SelectedItem[],
  action: SelectionAction,
): SelectedItem[] {
  if (action.type === "add") {
    if (isSelected(items, action.item.kind, action.item.id)) return [...items];
    return [...items, action.item];
  }
  return items.filter((item) => !(item.kind === action.kind && item.id === action.id));
}

export function isSelected(
  items: readonly SelectedItem[],
  kind: SelectionKind,
  id: string,
): boolean {
  return items.some((item) => item.kind === kind && item.id === id);
}
