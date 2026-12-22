import {
  createItineraryTemplateRequestSchema,
  updateItineraryTemplateRequestSchema,
  type ItineraryTemplateDetail,
} from "@ghar/contracts";
import type { CreateTemplateInput, UpdateTemplateInput } from "../api/templates-api";
import { issueField, lineList, parseWhole, splitList } from "../form-parse";

export type FormErrors<F extends string> = Partial<Record<F, string>>;
type Built<B, F extends string> = { ok: true; body: B } | { ok: false; errors: FormErrors<F> };

/** Errors from a contract check, keyed by the form field the issue belongs to. */
function contractErrors<F extends string>(
  issues: readonly { path: PropertyKey[]; message: string }[],
  fields: readonly F[],
): FormErrors<F> {
  const errors: FormErrors<F> = {};
  for (const issue of issues) {
    const field = issueField(issue.path.map(String).join("."), fields);
    if (field !== "form" && errors[field] === undefined) errors[field] = issue.message;
  }
  return errors;
}

/** "Save as template" form. */
export interface SaveTemplateValues {
  name: string;
  description: string;
  tags: string;
}
const SAVE_FIELDS = ["name", "description", "tags"] as const;

export function buildSaveTemplateBody(
  values: SaveTemplateValues,
  sourceItineraryId: string,
): Built<CreateTemplateInput, (typeof SAVE_FIELDS)[number]> {
  const candidate = {
    name: values.name.trim(),
    ...(values.description.trim() ? { description: values.description.trim() } : {}),
    tags: splitList(values.tags),
    sourceItineraryId,
  };
  const parsed = createItineraryTemplateRequestSchema.safeParse(candidate);
  if (parsed.success) return { ok: true, body: parsed.data };
  return { ok: false, errors: contractErrors(parsed.error.issues, SAVE_FIELDS) };
}

/** Edit details form: every header field of a template, as text. */
export interface TemplateDetailValues {
  name: string;
  description: string;
  tags: string;
  destinations: string[];
  nights: string;
  summary: string;
  inclusions: string;
  exclusions: string;
}
export type DetailField = keyof TemplateDetailValues;
const DETAIL_FIELDS: readonly DetailField[] = [
  "name",
  "description",
  "tags",
  "destinations",
  "nights",
  "summary",
  "inclusions",
  "exclusions",
];

export function detailValuesFrom(template: ItineraryTemplateDetail): TemplateDetailValues {
  return {
    name: template.name,
    description: template.description ?? "",
    tags: template.tags.join(", "),
    destinations: [...template.destinations],
    nights: String(template.nights),
    summary: template.summary ?? "",
    inclusions: template.inclusions.join("\n"),
    exclusions: template.exclusions.join("\n"),
  };
}

/**
 * PATCH body with only the fields that differ from the loaded template, plus expectedVersion. Returns
 * `body: undefined` when nothing changed, so the caller sends no request. Cleared optional text is sent as null.
 */
export function buildDetailPatch(
  values: TemplateDetailValues,
  template: ItineraryTemplateDetail,
): Built<UpdateTemplateInput | undefined, DetailField> {
  const errors: FormErrors<DetailField> = {};
  const nights = parseWhole(values.nights);
  if (nights === undefined) errors.nights = "Enter a whole number.";
  if (nights === undefined) return { ok: false, errors };

  const next = {
    name: values.name.trim(),
    description: values.description.trim() || null,
    tags: splitList(values.tags),
    destinations: [...values.destinations],
    nights,
    summary: values.summary.trim() || null,
    inclusions: lineList(values.inclusions),
    exclusions: lineList(values.exclusions),
  };
  const current = {
    name: template.name,
    description: template.description,
    tags: template.tags,
    destinations: template.destinations,
    nights: template.nights,
    summary: template.summary,
    inclusions: template.inclusions,
    exclusions: template.exclusions,
  };
  const changed = (Object.keys(next) as (keyof typeof next)[]).filter(
    (key) => JSON.stringify(next[key]) !== JSON.stringify(current[key]),
  );
  if (changed.length === 0) return { ok: true, body: undefined };

  const candidate = {
    expectedVersion: template.version,
    ...Object.fromEntries(changed.map((key) => [key, next[key]])),
  };
  const parsed = updateItineraryTemplateRequestSchema.safeParse(candidate);
  if (parsed.success) return { ok: true, body: parsed.data };
  return {
    ok: false,
    errors: { ...errors, ...contractErrors(parsed.error.issues, DETAIL_FIELDS) },
  };
}
