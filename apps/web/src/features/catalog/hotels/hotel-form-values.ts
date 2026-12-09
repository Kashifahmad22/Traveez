import {
  createHotelRequestSchema,
  updateHotelRequestSchema,
  type HotelDetail,
} from "@ghar/contracts";
import type { CreateHotelInput, UpdateHotelInput } from "../api/catalog-api";
import type { HotelCategoryValue, MealPlanValue } from "../labels";
import { issuesFromZod, type FormIssue } from "../shared/form-issues";
import { blankToNull, changedFields, parseList, withoutBlanks, type Wire } from "../shared/wire";

/** What the form holds: text as typed, lists as the user sees them. Rules live in the contract. */
export interface HotelFormValues {
  supplierId: string;
  name: string;
  starCategory: "" | HotelCategoryValue;
  addressLine: string;
  city: string;
  stateCode: string;
  country: string;
  contactPhone: string;
  contactEmail: string;
  checkInTime: string;
  checkOutTime: string;
  description: string;
  amenities: string;
  mealPlans: MealPlanValue[];
  internalNotes: string;
}

export type HotelFormField = keyof HotelFormValues;

export const HOTEL_FORM_FIELDS: readonly HotelFormField[] = [
  "supplierId",
  "name",
  "starCategory",
  "addressLine",
  "city",
  "stateCode",
  "country",
  "contactPhone",
  "contactEmail",
  "checkInTime",
  "checkOutTime",
  "description",
  "amenities",
  "mealPlans",
  "internalNotes",
];

export function emptyHotelFormValues(): HotelFormValues {
  return {
    supplierId: "",
    name: "",
    starCategory: "",
    addressLine: "",
    city: "",
    stateCode: "",
    country: "IN",
    contactPhone: "",
    contactEmail: "",
    checkInTime: "",
    checkOutTime: "",
    description: "",
    amenities: "",
    mealPlans: [],
    internalNotes: "",
  };
}

export function hotelFormValues(hotel: HotelDetail): HotelFormValues {
  return {
    supplierId: hotel.supplier.id,
    name: hotel.name,
    starCategory: hotel.starCategory ?? "",
    addressLine: hotel.addressLine ?? "",
    city: hotel.city,
    stateCode: hotel.stateCode ?? "",
    country: hotel.country,
    contactPhone: hotel.contactPhoneE164 ?? "",
    contactEmail: hotel.contactEmail ?? "",
    checkInTime: hotel.checkInTime ?? "",
    checkOutTime: hotel.checkOutTime ?? "",
    description: hotel.description ?? "",
    amenities: hotel.amenities.join(", "),
    mealPlans: [...hotel.mealPlans],
    internalNotes: hotel.internalNotes ?? "",
  };
}

/**
 * The request body the form means. `null` clears a field on update; `undefined` leaves it out (the
 * contract's default applies on create, and on update an empty country is simply not sent).
 */
function wireValues(values: HotelFormValues): Wire {
  return {
    supplierId: values.supplierId,
    name: values.name.trim(),
    starCategory: values.starCategory === "" ? null : values.starCategory,
    addressLine: blankToNull(values.addressLine),
    city: values.city.trim(),
    stateCode: blankToNull(values.stateCode),
    country: values.country.trim().toUpperCase() || undefined,
    contactPhone: blankToNull(values.contactPhone),
    contactEmail: blankToNull(values.contactEmail),
    checkInTime: blankToNull(values.checkInTime),
    checkOutTime: blankToNull(values.checkOutTime),
    description: blankToNull(values.description),
    amenities: parseList(values.amenities),
    mealPlans: [...values.mealPlans],
    internalNotes: blankToNull(values.internalNotes),
  };
}

/** The same fields as the server reports them, in the form's wire shape, for change detection. */
function wireBaseline(hotel: HotelDetail): Wire {
  return {
    supplierId: hotel.supplier.id,
    name: hotel.name,
    starCategory: hotel.starCategory,
    addressLine: hotel.addressLine,
    city: hotel.city,
    stateCode: hotel.stateCode,
    country: hotel.country,
    contactPhone: hotel.contactPhoneE164,
    contactEmail: hotel.contactEmail,
    checkInTime: hotel.checkInTime,
    checkOutTime: hotel.checkOutTime,
    description: hotel.description,
    amenities: hotel.amenities,
    mealPlans: hotel.mealPlans,
    internalNotes: hotel.internalNotes,
  };
}

export type HotelPlan =
  | { ok: true; kind: "create"; body: CreateHotelInput }
  | { ok: true; kind: "update"; body: UpdateHotelInput }
  | { ok: true; kind: "unchanged" }
  | { ok: false; issues: FormIssue<HotelFormField>[] };

/** Required fields the form checks itself, with plain copy, before the contract runs. */
function requiredIssues(values: HotelFormValues): FormIssue<HotelFormField>[] {
  const issues: FormIssue<HotelFormField>[] = [];
  if (values.supplierId === "") {
    issues.push({ field: "supplierId", message: "Choose a supplier." });
  }
  if (values.name.trim() === "") issues.push({ field: "name", message: "Enter the hotel name." });
  if (values.city.trim() === "") issues.push({ field: "city", message: "Enter the city." });
  return issues;
}

/** Plan for a new hotel: the contract's create schema decides what is valid. */
export function planHotelCreate(values: HotelFormValues): HotelPlan {
  const required = requiredIssues(values);
  if (required.length > 0) return { ok: false, issues: required };
  const body = withoutBlanks(wireValues(values));
  const parsed = createHotelRequestSchema.safeParse(body);
  if (!parsed.success) {
    return { ok: false, issues: issuesFromZod(parsed.error, HOTEL_FORM_FIELDS) };
  }
  return { ok: true, kind: "create", body: body as CreateHotelInput };
}

/**
 * Plan for an edit: only the fields that differ from the record the form opened with, plus its version.
 * Nothing changed means no request.
 */
export function planHotelUpdate(values: HotelFormValues, hotel: HotelDetail): HotelPlan {
  const required = requiredIssues(values);
  if (required.length > 0) return { ok: false, issues: required };
  const next = wireValues(values);
  const prev = wireBaseline(hotel);
  const changed = changedFields(next, prev);
  if (Object.keys(changed).length === 0) return { ok: true, kind: "unchanged" };
  const body = { expectedVersion: hotel.version, ...changed };
  const parsed = updateHotelRequestSchema.safeParse(body);
  if (!parsed.success) {
    return { ok: false, issues: issuesFromZod(parsed.error, HOTEL_FORM_FIELDS) };
  }
  return { ok: true, kind: "update", body: body as UpdateHotelInput };
}
