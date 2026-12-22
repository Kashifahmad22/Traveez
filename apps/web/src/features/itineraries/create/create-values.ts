import { createItineraryRequestSchema, type EnquiryDetail } from "@ghar/contracts";
import type { CreateItineraryInput } from "../api/itineraries-api";
import { issueField, parseWhole, splitList } from "../form-parse";

/** Text the create form holds. Numbers stay text until they are checked, so the user sees their own input. */
export interface CreateValues {
  title: string;
  /** Destination names, as the chip field holds them. */
  destinations: string[];
  travelStart: string;
  travelEnd: string;
  nights: string;
  adults: string;
  childAges: string;
  infants: string;
  summary: string;
}

export type CreateField = keyof CreateValues;
export type CreateErrors = Partial<Record<CreateField, string>>;

const FIELDS: readonly CreateField[] = [
  "title",
  "destinations",
  "travelStart",
  "travelEnd",
  "nights",
  "adults",
  "childAges",
  "infants",
  "summary",
];

type Prefill = Pick<
  EnquiryDetail,
  "destinations" | "travelStart" | "travelEnd" | "nights" | "adults" | "childAges" | "infants"
>;

/** Starting values for a new option: the enquiry's trip, which the sales person can change. */
export function prefillCreateValues(enquiry: Prefill): CreateValues {
  return {
    title: enquiry.destinations.join(" & ") || "Itinerary",
    destinations: [...enquiry.destinations],
    travelStart: enquiry.travelStart ?? "",
    travelEnd: enquiry.travelEnd ?? "",
    nights: String(enquiry.nights ?? 0),
    adults: String(enquiry.adults),
    childAges: enquiry.childAges.join(", "),
    infants: String(enquiry.infants),
    summary: "",
  };
}

type Parsed = { ok: true; body: CreateItineraryInput } | { ok: false; errors: CreateErrors };

/**
 * Builds the POST body from the form text and checks it with the contract schema. Optional empty fields are
 * left out of the body rather than sent as blanks. Field errors are keyed by the form's field names.
 * `templateId` (ENG-3) is sent only when a template was chosen.
 */
export function buildCreateBody(
  values: CreateValues,
  enquiryId: string,
  templateId?: string,
): Parsed {
  const errors: CreateErrors = {};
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
    enquiryId,
    title: values.title.trim(),
    destinations: [...values.destinations],
    ...(values.travelStart ? { travelStart: values.travelStart } : {}),
    ...(values.travelEnd ? { travelEnd: values.travelEnd } : {}),
    nights,
    adults,
    childAges,
    infants,
    ...(values.summary.trim() ? { summary: values.summary.trim() } : {}),
    ...(templateId ? { templateId } : {}),
  };
  const parsed = createItineraryRequestSchema.safeParse(candidate);
  if (parsed.success) return { ok: true, body: parsed.data };
  const next: CreateErrors = {};
  for (const issue of parsed.error.issues) {
    const field = issueField(issue.path.join("."), FIELDS);
    if (field !== "form" && next[field] === undefined) next[field] = issue.message;
  }
  return { ok: false, errors: next };
}
