import type { Destination, DestinationType } from "@ghar/contracts";

export const DESTINATION_IDS = {
  india: "01970000-0000-7000-8000-0000000000a1",
  goa: "01970000-0000-7000-8000-0000000000a2",
  calangute: "01970000-0000-7000-8000-0000000000a3",
  jaipur: "01970000-0000-7000-8000-0000000000a4",
  france: "01970000-0000-7000-8000-0000000000a5",
  paris: "01970000-0000-7000-8000-0000000000a6",
  oldGoa: "01970000-0000-7000-8000-0000000000a7",
} as const;

const NOW = "2026-12-01T08:00:00.000Z";

/** A destination as the API sends it (contract destinationSchema). Override only what a test needs. */
export function destinationFixture(
  overrides: Partial<Destination> & { id: string; name: string; type: DestinationType },
): Destination {
  return {
    aliases: [],
    parent: null,
    countryCode: "IN",
    isDomestic: true,
    path: overrides.name,
    activeChildCount: 0,
    archived: false,
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

/** The seed the list tests start from. Paths follow the parent chain, as the server computes them. */
export function sampleDestinations(): Destination[] {
  const india = destinationFixture({
    id: DESTINATION_IDS.india,
    name: "India",
    type: "COUNTRY",
    aliases: ["Bharat"],
    activeChildCount: 2,
  });
  const goa = destinationFixture({
    id: DESTINATION_IDS.goa,
    name: "Goa",
    type: "STATE",
    path: "Goa, India",
    parent: { id: DESTINATION_IDS.india, name: "India", type: "COUNTRY" },
    activeChildCount: 1,
  });
  const calangute = destinationFixture({
    id: DESTINATION_IDS.calangute,
    name: "Calangute",
    type: "AREA",
    path: "Calangute, Goa, India",
    parent: { id: DESTINATION_IDS.goa, name: "Goa", type: "STATE" },
  });
  const jaipur = destinationFixture({
    id: DESTINATION_IDS.jaipur,
    name: "Jaipur",
    type: "CITY",
    path: "Jaipur, India",
    aliases: ["Pink City"],
    parent: { id: DESTINATION_IDS.india, name: "India", type: "COUNTRY" },
  });
  const france = destinationFixture({
    id: DESTINATION_IDS.france,
    name: "France",
    type: "COUNTRY",
    countryCode: "FR",
    isDomestic: false,
    activeChildCount: 1,
  });
  const paris = destinationFixture({
    id: DESTINATION_IDS.paris,
    name: "Paris",
    type: "CITY",
    path: "Paris, France",
    countryCode: "FR",
    isDomestic: false,
    parent: { id: DESTINATION_IDS.france, name: "France", type: "COUNTRY" },
  });
  const oldGoa = destinationFixture({
    id: DESTINATION_IDS.oldGoa,
    name: "Old Goa",
    type: "CITY",
    path: "Old Goa, India",
    archived: true,
    parent: { id: DESTINATION_IDS.india, name: "India", type: "COUNTRY" },
    version: 2,
  });
  return [india, goa, calangute, jaipur, france, paris, oldGoa];
}
