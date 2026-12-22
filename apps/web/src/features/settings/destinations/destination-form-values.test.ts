import { destinationParentAllowed } from "@ghar/contracts";
import { describe, expect, it } from "vitest";
import {
  DESTINATION_IDS,
  destinationFixture,
  sampleDestinations,
} from "@/test/destination-fixtures";
import {
  buildCreateDestinationBody,
  buildUpdateDestinationBody,
  destinationFormValuesFrom,
  emptyDestinationFormValues,
  parentForType,
  type DestinationFormValues,
} from "./destination-form-values";

const GOA = { id: DESTINATION_IDS.goa, name: "Goa", type: "STATE" as const, path: "Goa, India" };

function values(overrides: Partial<DestinationFormValues> = {}): DestinationFormValues {
  return { ...emptyDestinationFormValues(), ...overrides };
}

describe("buildCreateDestinationBody", () => {
  it("sends a country with its code and no parent", () => {
    const result = buildCreateDestinationBody(
      values({ type: "COUNTRY", name: " Spain ", countryCode: "es", aliases: "Espana, Spain" }),
    );
    expect(result).toEqual({
      ok: true,
      body: { type: "COUNTRY", name: "Spain", countryCode: "ES", aliases: ["Espana", "Spain"] },
    });
    expect(result.ok && "parentId" in result.body).toBe(false);
  });

  it("sends a city with its parent and no country code", () => {
    const result = buildCreateDestinationBody(
      values({ type: "CITY", name: "Panaji", parent: GOA, countryCode: "IN" }),
    );
    expect(result).toEqual({
      ok: true,
      body: { type: "CITY", name: "Panaji", parentId: DESTINATION_IDS.goa, aliases: [] },
    });
    expect(result.ok && "countryCode" in result.body).toBe(false);
  });

  it("asks for the country code on a country", () => {
    const result = buildCreateDestinationBody(values({ type: "COUNTRY", name: "Spain" }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.countryCode).toBe("A country needs its code");
  });

  it("asks for a parent on any place that is not a country", () => {
    const result = buildCreateDestinationBody(values({ type: "AREA", name: "Baga" }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.parentId).toBe("Choose where this place is");
  });

  it("asks for a name", () => {
    const result = buildCreateDestinationBody(values({ type: "CITY", name: "  ", parent: GOA }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.name).toBe("Enter a name.");
  });

  it("refuses more than 10 other names", () => {
    const names = Array.from({ length: 11 }, (_, i) => `Name ${i}`).join(", ");
    const result = buildCreateDestinationBody(
      values({ type: "CITY", name: "X", parent: GOA, aliases: names }),
    );
    expect(result.ok).toBe(false);
  });
});

describe("buildUpdateDestinationBody", () => {
  const jaipur = sampleDestinations().find((d) => d.name === "Jaipur");
  if (!jaipur) throw new Error("fixture");

  it("sends only the changed fields with expectedVersion", () => {
    const result = buildUpdateDestinationBody(
      values({ ...destinationFormValuesFrom(jaipur), aliases: "Pink City, JP" }),
      jaipur,
    );
    expect(result).toEqual({
      ok: true,
      body: { expectedVersion: jaipur.version, aliases: ["Pink City", "JP"] },
    });
  });

  it("gives no body when nothing changed, so the dialog can simply close", () => {
    const result = buildUpdateDestinationBody(destinationFormValuesFrom(jaipur), jaipur);
    expect(result).toEqual({ ok: true, body: undefined });
  });

  it("moves to another parent with parentId", () => {
    const area = destinationFixture({
      id: "01970000-0000-7000-8000-0000000000b1",
      name: "Baga",
      type: "AREA",
      path: "Baga, Goa, India",
      parent: { id: DESTINATION_IDS.goa, name: "Goa", type: "STATE" },
    });
    const result = buildUpdateDestinationBody(
      values({
        ...destinationFormValuesFrom(area),
        parent: { ...GOA, id: DESTINATION_IDS.jaipur },
      }),
      area,
    );
    expect(result).toEqual({
      ok: true,
      body: { expectedVersion: 1, parentId: DESTINATION_IDS.jaipur },
    });
  });

  it("reads the parent's own path from the destination's path", () => {
    const calangute = sampleDestinations().find((d) => d.name === "Calangute");
    if (!calangute) throw new Error("fixture");
    expect(destinationFormValuesFrom(calangute).parent?.path).toBe("Goa, India");
  });
});

describe("parentForType", () => {
  it("keeps a parent that can hold the new type", () => {
    expect(parentForType(GOA, "AREA", destinationParentAllowed)).toEqual(GOA);
  });

  it("drops a parent that cannot hold the new type, and any parent for a country", () => {
    const city = { ...GOA, type: "CITY" as const };
    expect(parentForType(city, "STATE", destinationParentAllowed)).toBeUndefined();
    expect(parentForType(GOA, "COUNTRY", destinationParentAllowed)).toBeUndefined();
  });
});
