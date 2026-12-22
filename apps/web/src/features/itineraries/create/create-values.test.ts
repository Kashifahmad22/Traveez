import { describe, expect, it } from "vitest";
import { enquiryDetail } from "@/test/enquiry-fixtures";
import { ENQUIRY_ONE } from "@/test/enquiry-fixtures";
import { buildCreateBody, prefillCreateValues, type CreateValues } from "./create-values";

const VALUES: CreateValues = {
  title: "Goa weekend",
  destinations: ["Goa", "Gokarna"],
  travelStart: "2027-03-10",
  travelEnd: "2027-03-14",
  nights: "4",
  adults: "2",
  childAges: "7, 10",
  infants: "0",
  summary: "",
};

describe("prefillCreateValues", () => {
  it("starts from the enquiry's trip", () => {
    const values = prefillCreateValues(enquiryDetail());
    expect(values).toMatchObject({
      title: "Goa",
      destinations: ["Goa"],
      travelStart: "2027-03-10",
      travelEnd: "2027-03-14",
      nights: "4",
      adults: "2",
      childAges: "7",
      infants: "0",
    });
  });

  it("leaves dates empty when the enquiry has none", () => {
    const values = prefillCreateValues(enquiryDetail({ travelStart: null, travelEnd: null }));
    expect(values.travelStart).toBe("");
    expect(values.travelEnd).toBe("");
  });
});

describe("buildCreateBody", () => {
  it("builds the exact POST body, leaving out empty optional fields", () => {
    const result = buildCreateBody(VALUES, ENQUIRY_ONE);
    expect(result).toEqual({
      ok: true,
      body: {
        enquiryId: ENQUIRY_ONE,
        title: "Goa weekend",
        destinations: ["Goa", "Gokarna"],
        travelStart: "2027-03-10",
        travelEnd: "2027-03-14",
        nights: 4,
        adults: 2,
        childAges: [7, 10],
        infants: 0,
        // The contract fills empty lists by default.
        inclusions: [],
        exclusions: [],
      },
    });
  });

  it("omits blank dates and summary", () => {
    const result = buildCreateBody(
      { ...VALUES, travelStart: "", travelEnd: "", summary: "  " },
      ENQUIRY_ONE,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.body).not.toHaveProperty("travelStart");
    expect(result.body).not.toHaveProperty("travelEnd");
    expect(result.body).not.toHaveProperty("summary");
  });

  it("flags non-whole numbers on their fields without sending", () => {
    const result = buildCreateBody(
      { ...VALUES, nights: "four", adults: "", childAges: "7, x" },
      ENQUIRY_ONE,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.nights).toBe("Enter a whole number.");
    expect(result.errors.adults).toBe("Enter a whole number.");
    expect(result.errors.childAges).toMatch(/whole number/);
  });

  it("reports a trip whose end is before its start on the end date", () => {
    const result = buildCreateBody(
      { ...VALUES, travelStart: "2027-03-14", travelEnd: "2027-03-10" },
      ENQUIRY_ONE,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.travelEnd).toBe("Ends before it starts");
  });

  it("reports nights that do not match the dates on the nights field", () => {
    const result = buildCreateBody({ ...VALUES, nights: "2" }, ENQUIRY_ONE);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.nights).toBe("Does not match the dates");
  });

  it("requires at least one destination", () => {
    const result = buildCreateBody({ ...VALUES, destinations: [] }, ENQUIRY_ONE);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.destinations).toBeDefined();
  });
});
