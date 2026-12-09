import { describe, expect, it } from "vitest";
import { itineraryDays } from "@/test/itinerary-fixtures";
import { HOTEL_ID, VEHICLE_ID } from "@/test/catalog-fixtures";
import {
  addDay,
  addItemTo,
  daysSignature,
  dayPlanPayload,
  draftFromDays,
  moveDay,
  moveItemIn,
  newActivity,
  newHotelStay,
  newNote,
  newVehicle,
  removeDay,
  removeItemFrom,
  replaceItemIn,
  type DayDraft,
} from "./day-draft";
import { planErrorsFrom, planKeyFor } from "./day-errors";

function plan(): DayDraft[] {
  return draftFromDays(itineraryDays());
}

describe("draftFromDays and dayPlanPayload", () => {
  it("round-trips the saved plan into the exact request shape", () => {
    expect(dayPlanPayload(plan())).toEqual([
      {
        title: "Arrive in Panaji",
        description: "Check in and walk the beach.",
        overnightCity: "Goa",
        items: [
          {
            kind: "HOTEL_STAY",
            hotelId: HOTEL_ID,
            nights: 2,
            rooms: 1,
            mealPlan: "CP",
          },
        ],
      },
      {
        title: "Old Goa",
        items: [{ kind: "VEHICLE", vehicleId: VEHICLE_ID }],
      },
    ]);
  });

  it("keeps the server's availability flag on the draft item", () => {
    const days = draftFromDays(itineraryDays());
    const hotel = days[0]?.items[0];
    expect(hotel?.kind === "HOTEL_STAY" && hotel.available).toBe(true);
  });
});

describe("day operations", () => {
  it("adds a day titled by its position", () => {
    const next = addDay(plan());
    expect(next).toHaveLength(3);
    expect(next[2]?.title).toBe("Day 3");
    expect(dayPlanPayload(next)[2]).toEqual({ title: "Day 3", items: [] });
  });

  it("removes and moves days, leaving the others in order", () => {
    const days = plan();
    expect(removeDay(days, 0).map((d) => d.title)).toEqual(["Old Goa"]);
    expect(moveDay(days, 0, 1).map((d) => d.title)).toEqual(["Old Goa", "Arrive in Panaji"]);
    expect(moveDay(days, 1, -1).map((d) => d.title)).toEqual(["Old Goa", "Arrive in Panaji"]);
    // Moving past either end does nothing.
    expect(moveDay(days, 0, -1).map((d) => d.title)).toEqual(["Arrive in Panaji", "Old Goa"]);
    expect(moveDay(days, 1, 1).map((d) => d.title)).toEqual(["Arrive in Panaji", "Old Goa"]);
  });
});

describe("item operations", () => {
  it("adds hotel, vehicle, activity and note items with the exact request shapes", () => {
    let day: DayDraft = { ...(plan()[1] as DayDraft), items: [] };
    day = addItemTo(day, newHotelStay({ id: HOTEL_ID, label: "Sea View Resort, Goa" }));
    day = addItemTo(day, newVehicle({ id: VEHICLE_ID, label: "Innova (7 seats)" }));
    day = addItemTo(day, newActivity("Sunset cruise"));
    day = addItemTo(day, newNote("Carry sunscreen."));
    expect(dayPlanPayload([day])[0]?.items).toEqual([
      { kind: "HOTEL_STAY", hotelId: HOTEL_ID, nights: 1, rooms: 1 },
      { kind: "VEHICLE", vehicleId: VEHICLE_ID },
      { kind: "ACTIVITY", title: "Sunset cruise" },
      { kind: "NOTE", description: "Carry sunscreen." },
    ]);
  });

  it("removes, moves and replaces items in their day only", () => {
    const days = plan();
    const first = days[0] as DayDraft;
    const withTwo = addItemTo(first, newActivity("Market"));
    expect(removeItemFrom(withTwo, 1).items).toHaveLength(1);
    const moved = moveItemIn(withTwo, 1, -1);
    expect(moved.items.map((i) => i.kind)).toEqual(["ACTIVITY", "HOTEL_STAY"]);
    const replaced = replaceItemIn(withTwo, 0, newNote("Late check-out"));
    expect(replaced.items[0]?.kind).toBe("NOTE");
    expect(first.items).toHaveLength(1);
  });

  it("sends a stay's nights and rooms as numbers, and leaves blank optional text out", () => {
    const day = plan()[0] as DayDraft;
    const edited = replaceItemIn(day, 0, {
      ...(day.items[0] as Extract<DayDraft["items"][number], { kind: "HOTEL_STAY" }>),
      nights: "3",
      rooms: "2",
      mealPlan: "",
      roomDescription: "  ",
    });
    expect(dayPlanPayload([edited])[0]?.items).toEqual([
      { kind: "HOTEL_STAY", hotelId: HOTEL_ID, nights: 3, rooms: 2 },
    ]);
  });

  it("marks a stay's nights as NaN when it is not a whole number, so the check can refuse it", () => {
    const day = plan()[0] as DayDraft;
    const item = day.items[0] as Extract<DayDraft["items"][number], { kind: "HOTEL_STAY" }>;
    const [payloadDay] = dayPlanPayload([replaceItemIn(day, 0, { ...item, nights: "two" })]);
    const stay = payloadDay?.items?.[0] as { kind: string; nights?: number } | undefined;
    expect(stay?.kind).toBe("HOTEL_STAY");
    expect(Number.isNaN(stay?.nights)).toBe(true);
  });
});

describe("daysSignature", () => {
  it("is the same for an untouched plan and changes with any edit", () => {
    const days = plan();
    const saved = daysSignature(days);
    expect(daysSignature(plan())).toBe(saved);
    expect(
      daysSignature([{ ...(days[0] as DayDraft), title: "Renamed" }, days[1] as DayDraft]),
    ).not.toBe(saved);
    expect(daysSignature(addDay(days))).not.toBe(saved);
  });
});

describe("planKeyFor and planErrorsFrom", () => {
  it("maps day and item paths, in dot or bracket form", () => {
    expect(planKeyFor("days.2.title")).toBe("2");
    expect(planKeyFor("days[2].items[1].hotelId")).toBe("2.1");
    expect(planKeyFor("days.0.items.3.nights")).toBe("0.3");
    expect(planKeyFor("grants.0.scope")).toBeUndefined();
  });

  it("puts catalog_item_not_available on its item with the editor's copy", () => {
    const result = planErrorsFrom([
      {
        path: "days.1.items.0.hotelId",
        code: "catalog_item_not_available",
        message: "server text",
      },
    ]);
    expect(result.errors["1.0"]).toMatch(/no longer available/);
    expect(result.formMessage).toBeUndefined();
  });

  it("keeps plan-wide problems as a form message", () => {
    const result = planErrorsFrom([{ path: "", message: "Too many days" }]);
    expect(result.formMessage).toBe("Too many days");
    expect(result.errors).toEqual({});
  });
});
