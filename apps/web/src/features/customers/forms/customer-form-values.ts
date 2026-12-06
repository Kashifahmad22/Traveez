import {
  MAX_ALTERNATE_PHONES,
  MAX_CUSTOMER_TAGS,
  normalizePhone,
  type CustomerDetail,
} from "@ghar/contracts";

/**
 * Form state for create and edit. Everything is a string (or a row list) so inputs stay controlled;
 * the contract schemas decide what is valid. Empty optional fields are sent as absent or null, never "".
 */
export interface CustomerFormValues {
  type: string;
  displayName: string;
  phone: string;
  alternatePhones: { value: string }[];
  email: string;
  city: string;
  country: string;
  stateCode: string;
  gstin: string;
  source: string;
  tags: string;
  ownerEmployeeId: string;
}

export function emptyCustomerFormValues(): CustomerFormValues {
  return {
    type: "INDIVIDUAL",
    displayName: "",
    phone: "",
    alternatePhones: [],
    email: "",
    city: "",
    country: "IN",
    stateCode: "",
    gstin: "",
    source: "",
    tags: "",
    ownerEmployeeId: "",
  };
}

export function formValuesFromCustomer(customer: CustomerDetail): CustomerFormValues {
  return {
    type: customer.type,
    displayName: customer.displayName,
    phone: customer.phoneE164,
    alternatePhones: customer.alternatePhones.map((value) => ({ value })),
    email: customer.email ?? "",
    city: customer.city ?? "",
    country: customer.country,
    stateCode: customer.stateCode ?? "",
    gstin: customer.gstin ?? "",
    source: customer.source ?? "",
    tags: customer.tags.join(", "),
    ownerEmployeeId: "",
  };
}

/** Comma-separated tags to a list: trimmed, empty entries dropped. The contract limits count and length. */
export function parseTags(text: string): string[] {
  return text
    .split(",")
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);
}

/** Trimmed text, or undefined when empty (an absent optional field). */
function optionalText(value: string): string | undefined {
  const text = value.trim();
  return text === "" ? undefined : text;
}

function alternateList(values: CustomerFormValues): string[] {
  return values.alternatePhones.map((row) => row.value.trim()).filter((value) => value !== "");
}

/** Drops keys whose value is undefined, so an empty optional field is absent from the body. */
function withoutUndefined(body: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined));
}

/** The body for POST /customers, before contract validation (the caller parses it). */
export function buildCreatePayload(values: CustomerFormValues): Record<string, unknown> {
  const country = values.country.trim().toUpperCase();
  const tags = parseTags(values.tags);
  return withoutUndefined({
    type: values.type,
    displayName: values.displayName.trim(),
    phone: values.phone.trim(),
    alternatePhones: alternateList(values),
    email: optionalText(values.email),
    city: optionalText(values.city),
    country: country === "" ? "IN" : country,
    stateCode: optionalText(values.stateCode),
    gstin: optionalText(values.gstin)?.toUpperCase(),
    source: optionalText(values.source),
    tags,
    ownerEmployeeId: optionalText(values.ownerEmployeeId),
  });
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/**
 * The PATCH body: only the fields that differ from the loaded customer, plus expectedVersion. Phone
 * numbers are compared in E.164 so a re-typed number in another format is not a change.
 */
export function buildUpdatePayload(
  values: CustomerFormValues,
  original: CustomerDetail,
): Record<string, unknown> & { expectedVersion: number } {
  const body: Record<string, unknown> & { expectedVersion: number } = {
    expectedVersion: original.version,
  };
  if (values.type !== original.type) body.type = values.type;
  if (values.displayName.trim() !== original.displayName)
    body.displayName = values.displayName.trim();
  const phone = values.phone.trim();
  if (normalizePhone(phone) !== original.phoneE164) body.phone = phone;
  const alternates = alternateList(values);
  const originalAlternates = original.alternatePhones;
  const alternatesUnchanged =
    alternates.length === originalAlternates.length &&
    alternates.every((value, index) => normalizePhone(value) === originalAlternates[index]);
  if (!alternatesUnchanged) body.alternatePhones = alternates;
  const email = optionalText(values.email) ?? null;
  if (email !== (original.email ?? null)) body.email = email;
  const city = optionalText(values.city) ?? null;
  if (city !== (original.city ?? null)) body.city = city;
  const country = values.country.trim().toUpperCase() || "IN";
  if (country !== original.country) body.country = country;
  const stateCode = optionalText(values.stateCode) ?? null;
  if (stateCode !== (original.stateCode ?? null)) body.stateCode = stateCode;
  const gstin = optionalText(values.gstin)?.toUpperCase() ?? null;
  if (gstin !== (original.gstin ?? null)) body.gstin = gstin;
  const source = values.source === "" ? null : values.source;
  if (source !== (original.source ?? null)) body.source = source;
  const tags = parseTags(values.tags);
  if (!sameList(tags, original.tags)) body.tags = tags;
  return body;
}

/** True when the update body carries only expectedVersion (the contract rejects "Nothing to update"). */
export function hasChanges(body: Record<string, unknown> & { expectedVersion: number }): boolean {
  return Object.keys(body).some((key) => key !== "expectedVersion");
}

/** Limits shown next to the inputs. The contract enforces them; these are copy only. */
export const ALTERNATE_LIMIT_TEXT = `Up to ${MAX_ALTERNATE_PHONES} alternate numbers.`;
export const TAG_LIMIT_TEXT = `Up to ${MAX_CUSTOMER_TAGS} tags, separated by commas.`;
