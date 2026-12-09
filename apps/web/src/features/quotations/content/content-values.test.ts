import { describe, expect, it } from "vitest";
import { costingDraftVersion } from "@/test/quotation-fixtures";
import { buildContentRequest, contentFormDefaults, type ContentFormValues } from "./content-values";

function values(overrides: Partial<ContentFormValues> = {}): ContentFormValues {
  return {
    validUntil: "2027-01-31",
    inclusions: "Breakfast daily\n\n  Airport transfers  \n",
    exclusions: "",
    termsText: "  Rates subject to availability.  ",
    paymentTermsText: "",
    notesToCustomer: "",
    ...overrides,
  };
}

describe("buildContentRequest", () => {
  it("builds the PATCH body with expectedVersion, trimmed lists and null for empty text", () => {
    expect(buildContentRequest(values(), 4)).toEqual({
      ok: true,
      body: {
        expectedVersion: 4,
        validUntil: "2027-01-31",
        inclusions: ["Breakfast daily", "Airport transfers"],
        exclusions: [],
        termsText: "Rates subject to availability.",
        paymentTermsText: null,
        notesToCustomer: null,
      },
    });
  });

  it("sends null validity when the date is cleared", () => {
    const result = buildContentRequest(values({ validUntil: "" }), 1);
    expect(result).toMatchObject({ ok: true, body: { validUntil: null } });
  });

  it("rejects an invalid calendar date", () => {
    const result = buildContentRequest(values({ validUntil: "2027-02-31" }), 1);
    expect(result).toMatchObject({ ok: false, errors: { validUntil: "Pick a valid date." } });
  });

  it("limits the number of inclusions to 30", () => {
    const many = Array.from({ length: 31 }, (_, i) => `Item ${i}`).join("\n");
    expect(buildContentRequest(values({ inclusions: many }), 1)).toMatchObject({
      ok: false,
      errors: { inclusions: "Use at most 30 inclusions." },
    });
  });

  it("starts from the version's current text", () => {
    const defaults = contentFormDefaults(
      costingDraftVersion({ validUntil: null, inclusions: ["A", "B"] }) as never,
    );
    expect(defaults.inclusions).toBe("A\nB");
    expect(defaults.validUntil).toBe("");
  });
});
