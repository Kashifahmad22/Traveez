import { describe, expect, it } from "vitest";
import { hotelRate } from "@/test/hotel-rates-fixtures";
import { ROOM_ID } from "@/test/hotel-rates-fixtures";
import {
  DAY_SHORTCUTS,
  emptyRateValues,
  groupRates,
  planRate,
  planReviseReason,
  rateValues,
  type RateFormValues,
} from "./rate-plan";

const DATES = { validFrom: "2026-12-01", validTo: "2027-01-31" };

function values(overrides: Partial<RateFormValues> = {}): RateFormValues {
  return {
    ...emptyRateValues(DATES),
    roomCategoryId: ROOM_ID,
    seasonName: "Peak season",
    singleAmount: "15,000",
    doubleAmount: "18000.50",
    ...overrides,
  };
}

describe("rate form plan", () => {
  it("sends a weekend rate with days [6,7] when the Weekends shortcut is used", () => {
    const plan = planRate(values({ days: [...DAY_SHORTCUTS.weekends] }));
    expect(plan.ok).toBe(true);
    if (plan.ok) expect(plan.body.days).toEqual([6, 7]);
  });

  it("sends days ascending without repeats, whatever order they were ticked in", () => {
    const plan = planRate(values({ days: [7, 6, 6] }));
    expect(plan.ok && plan.body.days).toEqual([6, 7]);
  });

  it("turns typed rupees into integer paise strings, and blank optional amounts into null", () => {
    const plan = planRate(values());
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.body.singleMinor).toBe("1500000");
    expect(plan.body.doubleMinor).toBe("1800050");
    expect(plan.body.extraAdultMinor).toBeNull();
    expect(plan.body.childWithBedMinor).toBeNull();
    expect(plan.body.contractId).toBeNull();
  });

  it("rejects more decimals than the currency has, on the amount's own field", () => {
    const plan = planRate(values({ singleAmount: "100.505" }));
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.errors.singleAmount).toBe("Use at most 2 decimal places.");
  });

  it("asks for at least one day and a room before anything is sent", () => {
    const plan = planRate(values({ days: [], roomCategoryId: "" }));
    expect(plan.ok).toBe(false);
    if (!plan.ok) {
      expect(plan.errors.days).toBe("Choose at least one day of the week.");
      expect(plan.errors.roomCategoryId).toBe("Choose a room category.");
    }
  });

  it("starts a revision from the row, with amounts as plain text", () => {
    const values = rateValues(hotelRate());
    expect(values.singleAmount).toBe("15000.00");
    expect(values.doubleAmount).toBe("18000.00");
    expect(values.days).toEqual([6, 7]);
    expect(values.contractId).toBe("01970000-0000-7000-8000-000000008401");
  });

  it("needs a revision reason of at least five characters", () => {
    expect(planReviseReason("ok")).toMatchObject({ ok: false });
    expect(planReviseReason("  Hotel sent new card  ")).toEqual({
      ok: true,
      value: "Hotel sent new card",
    });
  });

  it("groups rows by room category, then meal plan, in the order given", () => {
    const groups = groupRates([
      hotelRate({ id: "a", mealPlan: "CP" }),
      hotelRate({ id: "b", mealPlan: "AP" }),
      hotelRate({ id: "c", mealPlan: "CP", days: [1, 2, 3, 4, 5] }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.plans.map((p) => [p.mealPlan, p.rows.map((r) => r.id)])).toEqual([
      ["CP", ["a", "c"]],
      ["AP", ["b"]],
    ]);
  });
});
