import { describe, expect, it } from "vitest";
import { roomCategory } from "@/test/hotel-rates-fixtures";
import { emptyRoomValues, planRoomCreate, planRoomUpdate, roomValues } from "./room-plan";

describe("room category plan", () => {
  it("shows the contract's occupancy rule on the maximum occupancy field", () => {
    const plan = planRoomCreate({
      ...emptyRoomValues(),
      name: "Family Suite",
      maxAdults: "2",
      maxChildren: "0",
      maxOccupancy: "5",
    });
    expect(plan.ok).toBe(false);
    if (!plan.ok) {
      expect(plan.errors.maxOccupancy).toBe(
        "maxOccupancy must be at least maxAdults and at most maxAdults + maxChildren",
      );
    }
  });

  it("accepts an occupancy that fits and sends the whole create body", () => {
    const plan = planRoomCreate({
      ...emptyRoomValues(),
      name: " Family Suite ",
      maxAdults: "2",
      maxChildren: "2",
      maxOccupancy: "4",
      bedType: "QUEEN",
    });
    expect(plan).toEqual({
      ok: true,
      body: {
        name: "Family Suite",
        maxAdults: 2,
        maxChildren: 2,
        maxOccupancy: 4,
        bedType: "QUEEN",
      },
    });
  });

  it("asks for whole numbers before the contract is consulted", () => {
    const plan = planRoomCreate({ ...emptyRoomValues(), name: "X", maxAdults: "two" });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.errors.maxAdults).toBe("Enter a whole number.");
  });

  it("sends only the changed fields, with the version the form opened with", () => {
    const room = roomCategory({ version: 4 });
    const values = { ...roomValues(room), name: "Deluxe Sea View Balcony" };
    expect(planRoomUpdate(values, room)).toEqual({
      ok: true,
      body: { expectedVersion: 4, name: "Deluxe Sea View Balcony" },
    });
  });

  it("sends the whole occupancy when one of its numbers changes, and null to clear the bed type", () => {
    const room = roomCategory();
    const values = { ...roomValues(room), maxChildren: "2", maxOccupancy: "4", bedType: "" };
    const plan = planRoomUpdate(values, room);
    expect(plan).toEqual({
      ok: true,
      body: {
        expectedVersion: room.version,
        occupancy: { maxAdults: 2, maxChildren: 2, maxOccupancy: 4 },
        bedType: null,
      },
    });
  });

  it("says nothing has changed rather than sending an empty update", () => {
    const room = roomCategory();
    expect(planRoomUpdate(roomValues(room), room)).toEqual({
      ok: false,
      errors: {},
      message: "Nothing has changed.",
    });
  });
});
