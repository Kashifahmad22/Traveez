import { describe, expect, it } from "vitest";
import { itineraryDetail } from "@/test/itinerary-fixtures";
import { buildHeaderPatch, headerValuesFrom, type HeaderValues } from "./header-values";

function values(overrides: Partial<HeaderValues> = {}): HeaderValues {
  return { ...headerValuesFrom(itineraryDetail()), ...overrides };
}

describe("headerValuesFrom", () => {
  it("shows the saved header as text", () => {
    expect(headerValuesFrom(itineraryDetail())).toEqual({
      title: "Goa weekend",
      destinations: ["Goa"],
      travelStart: "2027-03-10",
      travelEnd: "2027-03-14",
      nights: "4",
      adults: "2",
      childAges: "7",
      infants: "0",
      summary: "",
      inclusions: "Breakfast",
      exclusions: "",
    });
  });
});

describe("buildHeaderPatch", () => {
  it("builds the PATCH body with every header field and expectedVersion", () => {
    expect(
      buildHeaderPatch(
        values({ inclusions: "Breakfast\n\n Airport transfer ", exclusions: "" }),
        3,
      ),
    ).toEqual({
      ok: true,
      body: {
        expectedVersion: 3,
        title: "Goa weekend",
        destinations: ["Goa"],
        travelStart: "2027-03-10",
        travelEnd: "2027-03-14",
        nights: 4,
        adults: 2,
        childAges: [7],
        infants: 0,
        summary: null,
        inclusions: ["Breakfast", "Airport transfer"],
        exclusions: [],
      },
    });
  });

  it("sends cleared dates and a blank summary as null", () => {
    const result = buildHeaderPatch(values({ travelStart: "", travelEnd: "", summary: "  " }), 3);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.body).toMatchObject({ travelStart: null, travelEnd: null, summary: null });
  });

  it("refuses non-whole numbers on their fields", () => {
    const result = buildHeaderPatch(values({ adults: "two" }), 3);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.adults).toBe("Enter a whole number.");
  });

  it("reports nights that do not match the dates on the nights field", () => {
    const result = buildHeaderPatch(values({ nights: "5" }), 3);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.nights).toBe("Does not match the dates");
  });
});
