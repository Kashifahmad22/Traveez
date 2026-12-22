import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { pricingErrorTarget, quotationMutationMessage, quotationRuleCode } from "./messages";

function api(
  status: number,
  code: string,
  fieldErrors: { path: string; code: string; message: string }[] = [],
) {
  return new ApiError({ status, code: code as ApiError["code"], message: "x", fieldErrors });
}

describe("quotationMutationMessage", () => {
  it("names each 422 rule in plain words", () => {
    const error = api(422, "BUSINESS_RULE_VIOLATION", [
      { path: "", code: "quotation_expired", message: "x" },
    ]);
    expect(quotationRuleCode(error)).toBe("quotation_expired");
    expect(quotationMutationMessage(error)).toBe(
      "This version has passed its validity date. Revise the quotation to share it again.",
    );
  });

  it("explains a 422 self_approval_forbidden in plain words", () => {
    const error = api(422, "BUSINESS_RULE_VIOLATION", [
      { path: "", code: "self_approval_forbidden", message: "x" },
    ]);
    expect(quotationRuleCode(error)).toBe("self_approval_forbidden");
    expect(quotationMutationMessage(error)).toBe(
      "You finalised this version, so a colleague with approval rights must approve it.",
    );
  });

  it("gives a stale version (409) its own copy and never shows server text", () => {
    expect(quotationMutationMessage(api(409, "CONFLICT"))).toMatch(/changed by someone else/);
  });

  it("falls back to generic copy for unknown failures", () => {
    expect(quotationMutationMessage(api(500, "INTERNAL_ERROR"))).toBe("Something went wrong.");
    expect(quotationMutationMessage(new Error("boom"))).toBe("Something went wrong.");
  });
});

describe("pricingErrorTarget", () => {
  it.each([
    ["lines.2.unitCost.currency", { line: 2, field: "unitCost" }],
    ["lines.0.markup", { line: 0, field: "markup" }],
    ["lines.1", { line: 1, field: "line" }],
    ["lines.3.category", { line: 3, field: "line" }],
    ["supplyModel", { line: undefined, field: "quote" }],
  ])("maps %s", (path, target) => {
    expect(pricingErrorTarget(path)).toEqual(target);
  });
});
