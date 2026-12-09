import { describe, expect, it } from "vitest";
import { isSelected, selectionReducer, type SelectedItem } from "./selection-state";

const hotel: SelectedItem = { kind: "hotel", id: "h-1", name: "Sea View Resort", place: "Goa" };
const vehicle: SelectedItem = { kind: "vehicle", id: "v-1", name: "Innova", place: "Jaipur" };

describe("selection state", () => {
  it("adds an item once, even when it is added twice", () => {
    const once = selectionReducer([], { type: "add", item: hotel });
    const twice = selectionReducer(once, { type: "add", item: hotel });
    expect(twice).toEqual([hotel]);
  });

  it("keeps a hotel and a vehicle with the same id apart", () => {
    const items = selectionReducer([hotel], { type: "add", item: { ...vehicle, id: "h-1" } });
    expect(items).toHaveLength(2);
    expect(isSelected(items, "hotel", "h-1")).toBe(true);
    expect(isSelected(items, "vehicle", "h-1")).toBe(true);
  });

  it("removes only the matching kind and id", () => {
    const items = selectionReducer([hotel, vehicle], { type: "remove", kind: "hotel", id: "h-1" });
    expect(items).toEqual([vehicle]);
    expect(isSelected(items, "hotel", "h-1")).toBe(false);
  });

  it("removing an unknown item changes nothing", () => {
    const items = selectionReducer([hotel], { type: "remove", kind: "vehicle", id: "x" });
    expect(items).toEqual([hotel]);
  });

  it("does not mutate the previous list", () => {
    const before = [hotel];
    selectionReducer(before, { type: "add", item: vehicle });
    expect(before).toEqual([hotel]);
  });
});
