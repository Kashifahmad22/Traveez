/**
 * ENG-2-BE pure helpers of the itinerary builder: day dates, header date rules, plan comparison,
 * action offers, and the copy title. The database behaviour is covered by test/db/eng2-itineraries.
 */
import { describe, expect, it } from "vitest";
import { InvalidInputException } from "../src/access/exceptions";
import { copyTitle } from "../src/itineraries/itineraries.service";
import { checkHeaderDates, wireDate } from "../src/itineraries/itinerary-header";
import { samePlan, type PlanDayValues } from "../src/itineraries/itinerary-plan";
import { allowedActionsOf, dayDate } from "../src/itineraries/itinerary-views";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe("day dates", () => {
  it("day N is travelStart plus N-1 days, and null without a travelStart", () => {
    expect(dayDate(d("2027-01-10"), 1)).toBe("2027-01-10");
    expect(dayDate(d("2027-01-10"), 3)).toBe("2027-01-12");
    expect(dayDate(d("2027-12-31"), 2)).toBe("2028-01-01");
    expect(dayDate(null, 1)).toBeNull();
  });

  it("wire dates are the calendar day in UTC", () => {
    expect(wireDate(d("2027-02-28"))).toBe("2027-02-28");
    expect(wireDate(null)).toBeNull();
  });
});

describe("header date rules", () => {
  it("accepts equal dates with zero nights and matching nights", () => {
    expect(() =>
      checkHeaderDates({ travelStart: "2027-01-10", travelEnd: "2027-01-10", nights: 0 }),
    ).not.toThrow();
    expect(() =>
      checkHeaderDates({ travelStart: "2027-01-10", travelEnd: "2027-01-13", nights: 3 }),
    ).not.toThrow();
  });

  it("refuses an end before the start, and nights that do not match the dates", () => {
    expect(() =>
      checkHeaderDates({ travelStart: "2027-01-10", travelEnd: "2027-01-09", nights: 0 }),
    ).toThrow(InvalidInputException);
    expect(() =>
      checkHeaderDates({ travelStart: "2027-01-10", travelEnd: "2027-01-13", nights: 2 }),
    ).toThrow(InvalidInputException);
  });

  it("does not check nights when a date is missing", () => {
    expect(() =>
      checkHeaderDates({ travelStart: null, travelEnd: "2027-01-13", nights: 9 }),
    ).not.toThrow();
    expect(() =>
      checkHeaderDates({ travelStart: "2027-01-10", travelEnd: null, nights: 9 }),
    ).not.toThrow();
  });
});

describe("plan comparison", () => {
  const base = (): PlanDayValues[] => [
    {
      title: "Day",
      description: null,
      overnightCity: "Jaipur",
      items: [
        {
          kind: "NOTE",
          hotelId: null,
          vehicleId: null,
          nights: null,
          rooms: null,
          mealPlan: null,
          roomDescription: null,
          title: null,
          description: "Relax",
        },
      ],
    },
  ];

  it("equal plans compare equal whatever order their keys were written in", () => {
    const a = base();
    const b: PlanDayValues[] = [
      {
        overnightCity: "Jaipur",
        description: null,
        title: "Day",
        items: [
          {
            description: "Relax",
            title: null,
            roomDescription: null,
            mealPlan: null,
            rooms: null,
            nights: null,
            vehicleId: null,
            hotelId: null,
            kind: "NOTE",
          },
        ],
      },
    ];
    expect(samePlan(a, b)).toBe(true);
  });

  it("any changed value, item or day makes the plans differ", () => {
    const a = base();
    const renamed = base();
    const item = renamed[0]?.items[0];
    if (item) item.description = "Relax more";
    expect(samePlan(a, renamed)).toBe(false);
    expect(
      samePlan(a, [
        ...base(),
        { title: "Extra", description: null, overnightCity: null, items: [] },
      ]),
    ).toBe(false);
    expect(samePlan(a, [])).toBe(false);
  });
});

describe("allowed actions", () => {
  const open = { archivedAt: null };
  const archived = { archivedAt: d("2027-01-01") };
  const all = { edit: true, remove: true, duplicate: true };

  it("an open option offers edit, duplicate and archive", () => {
    expect(allowedActionsOf(open, false, all)).toEqual(["edit", "duplicate", "archive"]);
  });

  it("an archived option offers restore only", () => {
    expect(allowedActionsOf(archived, false, all)).toEqual(["restore"]);
  });

  it("a closed enquiry closes edit, duplicate and restore; archive stays available", () => {
    expect(allowedActionsOf(open, true, all)).toEqual(["archive"]);
    expect(allowedActionsOf(archived, true, all)).toEqual([]);
  });

  it("each action follows its own permission", () => {
    expect(allowedActionsOf(open, false, { edit: false, remove: false, duplicate: true })).toEqual([
      "duplicate",
    ]);
    expect(allowedActionsOf(open, false, { edit: false, remove: false, duplicate: false })).toEqual(
      [],
    );
  });
});

describe("copy title", () => {
  it("adds the copy suffix and keeps the 200-character limit", () => {
    expect(copyTitle("Goa trip")).toBe("Goa trip (copy)");
    expect(copyTitle("x".repeat(200))).toHaveLength(200);
  });
});
