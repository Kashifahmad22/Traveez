import {
  createSupplierRequestSchema,
  SUPPLIER_GST_STATUSES,
  supplierTaxIssues,
  updateSupplierRequestSchema,
  type CreateSupplierRequest,
  type SupplierDetail,
  type SupplierFamily,
  type UpdateSupplierRequest,
} from "@ghar/contracts";
import { FAMILY_CONFIG, fixedCategoryOf } from "../family";

/** Form state: every control is a string, "" meaning "not entered". */
export interface SupplierFormValues {
  category: string;
  name: string;
  legalName: string;
  contactName: string;
  phone: string;
  whatsapp: string;
  email: string;
  city: string;
  stateCode: string;
  country: string;
  gstStatus: string;
  gstin: string;
  gstStateCode: string;
  notes: string;
}

export type SupplierFormField = keyof SupplierFormValues;
export type GstStatus = (typeof SUPPLIER_GST_STATUSES)[number];

export interface FormIssue {
  /** A form field, or "form" for a message that belongs to the whole form. */
  path: SupplierFormField | "form";
  message: string;
}

export type SavePlan =
  | { ok: true; kind: "create"; body: CreateSupplierRequest }
  | { ok: true; kind: "update"; body: UpdateSupplierRequest; gstChanged: boolean }
  | { ok: true; kind: "unchanged" }
  | { ok: false; issues: FormIssue[] };

const FIELDS: ReadonlySet<string> = new Set<SupplierFormField>([
  "category",
  "name",
  "legalName",
  "contactName",
  "phone",
  "whatsapp",
  "email",
  "city",
  "stateCode",
  "country",
  "gstStatus",
  "gstin",
  "gstStateCode",
  "notes",
]);

/** Server or schema paths that name a form field; anything else is shown at form level. */
export function toFormPath(path: string): SupplierFormField | "form" {
  return FIELDS.has(path) ? (path as SupplierFormField) : "form";
}

export function emptySupplierFormValues(family: SupplierFamily): SupplierFormValues {
  return {
    category: fixedCategoryOf(family) ?? "",
    name: "",
    legalName: "",
    contactName: "",
    phone: "",
    whatsapp: "",
    email: "",
    city: "",
    stateCode: "",
    country: "IN",
    gstStatus: "UNKNOWN",
    gstin: "",
    gstStateCode: "",
    notes: "",
  };
}

export function supplierFormValues(supplier: SupplierDetail): SupplierFormValues {
  return {
    category: supplier.category,
    name: supplier.name,
    legalName: supplier.legalName ?? "",
    contactName: supplier.contactName ?? "",
    phone: supplier.phoneE164 ?? "",
    whatsapp: supplier.whatsappE164 ?? "",
    email: supplier.email ?? "",
    city: supplier.city ?? "",
    stateCode: supplier.stateCode ?? "",
    country: supplier.country,
    gstStatus: supplier.gstStatus,
    gstin: supplier.gstin ?? "",
    gstStateCode: supplier.gstStateCode ?? "",
    notes: supplier.notes ?? "",
  };
}

/** The GSTIN's first two digits are the registered state (D-056); used only to pre-fill the field. */
export function stateFromGstin(gstin: string): string | undefined {
  const digits = gstin.trim().slice(0, 2);
  return /^[0-9]{2}$/.test(digits) ? digits : undefined;
}

function text(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function nullableText(value: string): string | null {
  return text(value) ?? null;
}

function gstStatusOf(values: SupplierFormValues): GstStatus {
  return SUPPLIER_GST_STATUSES.find((s) => s === values.gstStatus) ?? "UNKNOWN";
}

/** GSTIN and registered state count only for a REGISTERED supplier; otherwise they are cleared. */
function registrationOf(values: SupplierFormValues) {
  const registered = gstStatusOf(values) === "REGISTERED";
  return {
    gstin: registered ? nullableText(values.gstin.toUpperCase()) : null,
    gstStateCode: registered ? nullableText(values.gstStateCode) : null,
  };
}

/** The tax rules of the contract, applied to the whole form (the server applies them to the merged record). */
function taxIssuesOf(values: SupplierFormValues): FormIssue[] {
  const registration = registrationOf(values);
  return supplierTaxIssues({
    country: values.country.trim().toUpperCase() || "IN",
    stateCode: nullableText(values.stateCode),
    gstStatus: gstStatusOf(values),
    gstin: registration.gstin,
    gstStateCode: registration.gstStateCode,
  }).map((issue) => ({ path: toFormPath(issue.path), message: issue.message }));
}

function nameIssues(values: SupplierFormValues): FormIssue[] {
  return text(values.name) === undefined
    ? [{ path: "name", message: "Enter the supplier's name." }]
    : [];
}

function fromZodIssues(issues: readonly { path: PropertyKey[]; message: string }[]): FormIssue[] {
  return issues.map((issue) => {
    const first = issue.path[0];
    return { path: toFormPath(typeof first === "string" ? first : ""), message: issue.message };
  });
}

/** Create payload. Blank optional fields are left out; GST fields only for a REGISTERED supplier. */
export function planCreate(values: SupplierFormValues, family: SupplierFamily): SavePlan {
  const issues: FormIssue[] = [];
  const allowed = FAMILY_CONFIG[family].categories as readonly string[];
  if (values.category === "") issues.push({ path: "category", message: "Choose a category." });
  else if (!allowed.includes(values.category)) {
    issues.push({ path: "category", message: "Choose a category from this list." });
  }
  issues.push(...nameIssues(values), ...taxIssuesOf(values));
  if (issues.length > 0) return { ok: false, issues };

  const registration = registrationOf(values);
  const candidate = {
    category: values.category,
    name: values.name.trim(),
    legalName: text(values.legalName),
    contactName: text(values.contactName),
    phone: text(values.phone),
    whatsapp: text(values.whatsapp),
    email: text(values.email),
    city: text(values.city),
    stateCode: text(values.stateCode),
    country: values.country.trim().toUpperCase() || "IN",
    gstStatus: gstStatusOf(values),
    gstin: registration.gstin ?? undefined,
    gstStateCode: registration.gstStateCode ?? undefined,
    notes: text(values.notes),
  };
  const parsed = createSupplierRequestSchema.safeParse(candidate);
  if (!parsed.success) return { ok: false, issues: fromZodIssues(parsed.error.issues) };
  return { ok: true, kind: "create", body: parsed.data };
}

/**
 * Edit payload: only the fields that differ from the stored supplier, plus expectedVersion. Clearing a
 * field sends null. Nothing changed means no request at all.
 */
export function planUpdate(values: SupplierFormValues, original: SupplierDetail): SavePlan {
  const issues = [...nameIssues(values), ...taxIssuesOf(values)];
  if (issues.length > 0) return { ok: false, issues };

  const before = supplierFormValues(original);
  const registration = registrationOf(values);
  const body: Record<string, unknown> = {};
  const country = values.country.trim().toUpperCase() || "IN";

  if (values.name.trim() !== original.name) body.name = values.name.trim();
  const optionalFields = [
    "legalName",
    "contactName",
    "phone",
    "whatsapp",
    "email",
    "city",
    "stateCode",
    "notes",
  ] as const;
  for (const key of optionalFields) {
    const next = nullableText(values[key]);
    const prev = text(before[key]) ?? null;
    if (next !== prev) body[key] = next;
  }
  if (country !== original.country) body.country = country;
  if (gstStatusOf(values) !== original.gstStatus) body.gstStatus = gstStatusOf(values);
  if (registration.gstin !== original.gstin) body.gstin = registration.gstin;
  if (registration.gstStateCode !== original.gstStateCode) {
    body.gstStateCode = registration.gstStateCode;
  }

  if (Object.keys(body).length === 0) return { ok: true, kind: "unchanged" };
  const parsed = updateSupplierRequestSchema.safeParse({
    expectedVersion: original.version,
    ...body,
  });
  if (!parsed.success) return { ok: false, issues: fromZodIssues(parsed.error.issues) };
  const gstChanged = "gstStatus" in body || "gstin" in body || "gstStateCode" in body;
  return { ok: true, kind: "update", body: parsed.data, gstChanged };
}
