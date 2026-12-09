import {
  calendarDateSchema,
  updateDraftContentRequestSchema,
  type QuotationVersion,
} from "@ghar/contracts";
import type { z } from "zod";

type ContentRequestBody = z.infer<typeof updateDraftContentRequestSchema>;

/**
 * Form state for the customer-facing text of a DRAFT. Lists are edited one item per line. Everything here is
 * text; no money is typed on this form.
 */
export interface ContentFormValues {
  validUntil: string;
  inclusions: string;
  exclusions: string;
  termsText: string;
  paymentTermsText: string;
  notesToCustomer: string;
}

export type ContentFieldErrors = Partial<Record<keyof ContentFormValues, string>>;

export function contentFormDefaults(version: QuotationVersion): ContentFormValues {
  return {
    validUntil: version.validUntil ?? "",
    inclusions: version.inclusions.join("\n"),
    exclusions: version.exclusions.join("\n"),
    termsText: version.termsText ?? "",
    paymentTermsText: version.paymentTermsText ?? "",
    notesToCustomer: version.notesToCustomer ?? "",
  };
}

function listFrom(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function textOrNull(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === "" ? null : trimmed;
}

export type ContentBuildResult =
  { ok: true; body: ContentRequestBody } | { ok: false; errors: ContentFieldErrors };

/**
 * Builds the PATCH body for the draft content. Empty text becomes null (cleared), empty validity becomes null
 * (no validity date). The body is checked against the contract before it is returned.
 */
export function buildContentRequest(
  values: ContentFormValues,
  expectedVersion: number,
): ContentBuildResult {
  const errors: ContentFieldErrors = {};
  let validUntil: string | null = null;
  if (values.validUntil.trim() !== "") {
    const parsed = calendarDateSchema.safeParse(values.validUntil.trim());
    if (parsed.success) validUntil = parsed.data;
    else errors.validUntil = "Pick a valid date.";
  }
  const inclusions = listFrom(values.inclusions);
  const exclusions = listFrom(values.exclusions);
  if (inclusions.length > 30) errors.inclusions = "Use at most 30 inclusions.";
  if (exclusions.length > 30) errors.exclusions = "Use at most 30 exclusions.";
  if (inclusions.some((item) => item.length > 300))
    errors.inclusions = "Each inclusion can be 300 characters at most.";
  if (exclusions.some((item) => item.length > 300))
    errors.exclusions = "Each exclusion can be 300 characters at most.";
  const texts = {
    termsText: textOrNull(values.termsText),
    paymentTermsText: textOrNull(values.paymentTermsText),
    notesToCustomer: textOrNull(values.notesToCustomer),
  };
  for (const key of ["termsText", "paymentTermsText", "notesToCustomer"] as const) {
    const text = texts[key];
    if (text !== null && text.length > 8000) errors[key] = "Use at most 8,000 characters.";
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const body = {
    expectedVersion,
    validUntil,
    inclusions,
    exclusions,
    ...texts,
  };
  return { ok: true, body: updateDraftContentRequestSchema.parse(body) };
}
