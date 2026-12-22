import { updateItineraryRequestSchema, type ItineraryDetail } from "@ghar/contracts";
import type { UpdateItineraryInput } from "../api/itineraries-api";
import { issueField, lineList, parseWhole, splitList } from "../form-parse";

/** Header values as the editor holds them. Destinations are a list of names; the other lists are edited as text. */
export interface HeaderValues {
  title: string;
  destinations: string[];
  travelStart: string;
  travelEnd: string;
  nights: string;
  adults: string;
  childAges: string;
  infants: string;
  summary: string;
  inclusions: string;
  exclusions: string;
}

export type HeaderField = keyof HeaderValues;
export type HeaderErrors = Partial<Record<HeaderField, string>>;

const FIELDS: readonly HeaderField[] = [
  "title",
  "destinations",
  "travelStart",
  "travelEnd",
  "nights",
  "adults",
  "childAges",
  "infants",
  "summary",
  "inclusions",
  "exclusions",
];

export function headerValuesFrom(itinerary: ItineraryDetail): HeaderValues {
  return {
    title: itinerary.title,
    destinations: [...itinerary.destinations],
    travelStart: itinerary.travelStart ?? "",
    travelEnd: itinerary.travelEnd ?? "",
    nights: String(itinerary.nights),
    adults: String(itinerary.adults),
    childAges: itinerary.childAges.join(", "),
    infants: String(itinerary.infants),
    summary: itinerary.summary ?? "",
    inclusions: itinerary.inclusions.join("\n"),
    exclusions: itinerary.exclusions.join("\n"),
  };
}

type Built = { ok: true; body: UpdateItineraryInput } | { ok: false; errors: HeaderErrors };

/**
 * PATCH body for the header: every header field plus expectedVersion. Empty optional dates and summary are sent
 * as null (clears them). The contract checks ranges and that the nights match the dates.
 */
export function buildHeaderPatch(values: HeaderValues, expectedVersion: number): Built {
  const errors: HeaderErrors = {};
  const nights = parseWhole(values.nights);
  const adults = parseWhole(values.adults);
  const infants = parseWhole(values.infants);
  if (nights === undefined) errors.nights = "Enter a whole number.";
  if (adults === undefined) errors.adults = "Enter a whole number.";
  if (infants === undefined) errors.infants = "Enter a whole number.";
  const ages = splitList(values.childAges).map((age) => parseWhole(age));
  const childAges = ages.filter((age): age is number => age !== undefined);
  if (childAges.length !== ages.length) {
    errors.childAges = "Enter each child's age as a whole number, separated by commas.";
  }
  if (nights === undefined || adults === undefined || infants === undefined) {
    return { ok: false, errors };
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const candidate = {
    expectedVersion,
    title: values.title.trim(),
    destinations: [...values.destinations],
    travelStart: values.travelStart || null,
    travelEnd: values.travelEnd || null,
    nights,
    adults,
    childAges,
    infants,
    summary: values.summary.trim() || null,
    inclusions: lineList(values.inclusions),
    exclusions: lineList(values.exclusions),
  };
  const parsed = updateItineraryRequestSchema.safeParse(candidate);
  if (parsed.success) return { ok: true, body: parsed.data };
  const next: HeaderErrors = {};
  for (const issue of parsed.error.issues) {
    const field = issueField(issue.path.join("."), FIELDS);
    if (field !== "form" && next[field] === undefined) next[field] = issue.message;
  }
  return { ok: false, errors: next };
}
