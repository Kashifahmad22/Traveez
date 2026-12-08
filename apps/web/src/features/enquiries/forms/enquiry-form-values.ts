import {
  createEnquiryRequestSchema,
  MAX_ENQUIRY_PAX,
  updateEnquiryRequestSchema,
  zodIssuesToFieldErrors,
  type CreateEnquiryRequest,
  type EnquiryDetail,
  type UpdateEnquiryRequest,
} from "@ghar/contracts";
import type { z } from "zod";
import type { ENQUIRY_PRIORITIES, TRIP_TYPES } from "@ghar/contracts";
import { paiseToRupeesInput, rupeesToPaise } from "../money";

/**
 * Form state for create and edit. Everything is text so inputs stay controlled. The contract schemas
 * decide what is valid; this module converts text to the wire shape (paise strings, numbers, nulls) and
 * runs the form's own pre-checks so each problem lands on its field. Nights are derived from the two
 * dates when both are set. Nothing here totals or prices anything.
 */

export const CHILD_AGE_MIN = 0;
export const CHILD_AGE_MAX = 17;
const MAX_NIGHTS = 90;

export interface EnquiryFormValues {
  customerId: string;
  destinations: { value: string }[];
  tripType: (typeof TRIP_TYPES)[number];
  startingCity: string;
  travelStart: string;
  travelEnd: string;
  flexibleDates: boolean;
  nights: string;
  adults: string;
  /** One row per child; the number of rows is the child count. */
  childAges: { age: string }[];
  infants: string;
  requirements: string;
  /** Rupees as typed, e.g. "1,25,000" or "1250.50". Converted to paise on save. */
  budget: string;
  source: string;
  priority: (typeof ENQUIRY_PRIORITIES)[number];
  remarks: string;
}

export interface Issue {
  /** Form field name; child ages use `childAges.<index>`. */
  path: string;
  message: string;
}

export type PayloadResult<T> = { ok: true; body: T } | { ok: false; issues: Issue[] };

export function emptyEnquiryFormValues(customerId = ""): EnquiryFormValues {
  return {
    customerId,
    destinations: [{ value: "" }],
    tripType: "DOMESTIC",
    startingCity: "",
    travelStart: "",
    travelEnd: "",
    flexibleDates: false,
    nights: "",
    adults: "2",
    childAges: [],
    infants: "0",
    requirements: "",
    budget: "",
    source: "",
    priority: "NORMAL",
    remarks: "",
  };
}

/** The edit form's starting values, from the server's current view of the enquiry. */
export function formValuesFromEnquiry(enquiry: EnquiryDetail): EnquiryFormValues {
  return {
    customerId: enquiry.customer.id,
    destinations: enquiry.destinations.map((value) => ({ value })),
    tripType: enquiry.tripType,
    startingCity: enquiry.startingCity ?? "",
    travelStart: enquiry.travelStart ?? "",
    travelEnd: enquiry.travelEnd ?? "",
    flexibleDates: enquiry.flexibleDates,
    nights: enquiry.nights === null ? "" : String(enquiry.nights),
    adults: String(enquiry.adults),
    childAges: enquiry.childAges.map((age) => ({ age: String(age) })),
    infants: String(enquiry.infants),
    requirements: enquiry.requirements ?? "",
    budget: enquiry.budgetPaise === null ? "" : paiseToRupeesInput(enquiry.budgetPaise),
    source: enquiry.source ?? "",
    priority: enquiry.priority,
    remarks: enquiry.remarks ?? "",
  };
}

/** Whole days between two calendar dates ("YYYY-MM-DD"). Calendar arithmetic in UTC, no time zone. */
export function nightsBetween(start: string, end: string): number {
  const DAY_MS = 86_400_000;
  return Math.round((Date.parse(end) - Date.parse(start)) / DAY_MS);
}

/** Nights derived from the dates when both are set and the end is not before the start. */
export function derivedNights(values: Pick<EnquiryFormValues, "travelStart" | "travelEnd">) {
  if (!values.travelStart || !values.travelEnd) return undefined;
  const nights = nightsBetween(values.travelStart, values.travelEnd);
  return Number.isFinite(nights) && nights >= 0 ? nights : undefined;
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Text → whole number within bounds. Empty reports "Enter ..."; anything else out of range says so. */
function wholeNumber(
  text: string,
  path: string,
  label: string,
  min: number,
  max: number,
): { value: number | undefined; issue: Issue | undefined } {
  const trimmed = text.trim();
  if (trimmed === "") {
    return { value: undefined, issue: { path, message: `Enter ${label}.` } };
  }
  const value = /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    return {
      value: undefined,
      issue: {
        path,
        message: `${capitalise(label)} must be a whole number from ${min} to ${max}.`,
      },
    };
  }
  return { value, issue: undefined };
}

interface Collected {
  issues: Issue[];
  destinations: string[];
  adults: number | undefined;
  infants: number | undefined;
  childAges: number[];
  nights: number | undefined;
  budgetPaise: string | undefined;
  /** Nights text was blank and the form is in edit mode: the field is cleared on the server. */
  nightsCleared: boolean;
  budgetCleared: boolean;
}

/** The pre-checks the schema would otherwise word poorly (blank or out-of-range numbers, budget text). */
function collect(values: EnquiryFormValues): Collected {
  const issues: Issue[] = [];
  const destinations = values.destinations
    .map((row) => row.value.trim())
    .filter((value) => value !== "");
  if (destinations.length === 0) {
    issues.push({ path: "destinations", message: "Add at least one destination." });
  }
  const adults = wholeNumber(values.adults, "adults", "the number of adults", 1, MAX_ENQUIRY_PAX);
  const infants = wholeNumber(
    values.infants || "0",
    "infants",
    "the number of infants",
    0,
    MAX_ENQUIRY_PAX,
  );
  if (adults.issue) issues.push(adults.issue);
  if (infants.issue) issues.push(infants.issue);

  const childAges: number[] = [];
  values.childAges.forEach((row, index) => {
    const age = wholeNumber(
      row.age,
      `childAges.${index}`,
      "the child's age",
      CHILD_AGE_MIN,
      CHILD_AGE_MAX,
    );
    if (age.issue) {
      issues.push({
        path: `childAges.${index}`,
        message: `Enter the child's age (${CHILD_AGE_MIN} to ${CHILD_AGE_MAX}).`,
      });
    } else if (age.value !== undefined) {
      childAges.push(age.value);
    }
  });

  const derived = derivedNights(values);
  const nightsBlank = values.nights.trim() === "";
  let nights: number | undefined = derived;
  if (derived === undefined && !nightsBlank) {
    const parsed = wholeNumber(values.nights, "nights", "the number of nights", 1, MAX_NIGHTS);
    if (parsed.issue) issues.push(parsed.issue);
    nights = parsed.value;
  }

  let budgetPaise: string | undefined;
  const budgetBlank = values.budget.trim() === "";
  if (!budgetBlank) {
    const paise = rupeesToPaise(values.budget);
    if (paise.ok) budgetPaise = paise.paise;
    else issues.push({ path: "budgetPaise", message: paise.message });
  }

  return {
    issues,
    destinations,
    adults: adults.value,
    infants: infants.value,
    childAges,
    nights,
    budgetPaise,
    nightsCleared: derived === undefined && nightsBlank,
    budgetCleared: budgetBlank,
  };
}

function trimmedOrUndefined(text: string): string | undefined {
  const value = text.trim();
  return value === "" ? undefined : value;
}

/** Form → POST /enquiries body. The contract schema has the final say; issues keep their field names. */
export function buildCreatePayload(
  values: EnquiryFormValues,
  options: { ownerEmployeeId?: string | undefined },
): PayloadResult<CreateEnquiryRequest> {
  const c = collect(values);
  const raw = {
    customerId: values.customerId,
    destinations: c.destinations,
    tripType: values.tripType,
    startingCity: trimmedOrUndefined(values.startingCity),
    travelStart: trimmedOrUndefined(values.travelStart),
    travelEnd: trimmedOrUndefined(values.travelEnd),
    flexibleDates: values.flexibleDates,
    nights: c.nights,
    adults: c.adults,
    childAges: c.childAges,
    infants: c.infants,
    requirements: trimmedOrUndefined(values.requirements),
    budgetPaise: c.budgetPaise,
    source: values.source === "" ? undefined : values.source,
    priority: values.priority,
    remarks: trimmedOrUndefined(values.remarks),
    ownerEmployeeId: options.ownerEmployeeId,
  };
  return check(c.issues, createEnquiryRequestSchema, raw);
}

/** Form → PATCH /enquiries/:id body. Cleared optional fields are sent as null (the contract allows it). */
export function buildUpdatePayload(
  values: EnquiryFormValues,
  options: { expectedVersion: number },
): PayloadResult<UpdateEnquiryRequest> {
  const c = collect(values);
  const orNull = (text: string) => trimmedOrUndefined(text) ?? null;
  const raw = {
    expectedVersion: options.expectedVersion,
    destinations: c.destinations,
    tripType: values.tripType,
    startingCity: orNull(values.startingCity),
    travelStart: orNull(values.travelStart),
    travelEnd: orNull(values.travelEnd),
    flexibleDates: values.flexibleDates,
    nights: c.nightsCleared ? null : c.nights,
    adults: c.adults,
    childAges: c.childAges,
    infants: c.infants,
    requirements: orNull(values.requirements),
    budgetPaise: c.budgetCleared ? null : c.budgetPaise,
    source: values.source === "" ? null : values.source,
    priority: values.priority,
    remarks: orNull(values.remarks),
  };
  return check(c.issues, updateEnquiryRequestSchema, raw);
}

function check<T>(preIssues: Issue[], schema: z.ZodType<T>, raw: unknown): PayloadResult<T> {
  if (preIssues.length > 0) return { ok: false, issues: preIssues };
  const parsed = schema.safeParse(raw);
  if (parsed.success) return { ok: true, body: parsed.data };
  return {
    ok: false,
    issues: zodIssuesToFieldErrors(parsed.error).map((issue) => ({
      path: issue.path,
      message: issue.message,
    })),
  };
}
