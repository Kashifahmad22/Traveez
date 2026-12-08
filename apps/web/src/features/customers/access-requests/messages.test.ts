import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/errors";
import {
  businessRuleCode,
  customerMutationMessage,
  lookupFailureMessage,
  rateLimitMessage,
} from "../messages";

function apiError(init: ConstructorParameters<typeof ApiError>[0]) {
  return new ApiError(init);
}

describe("rate limit copy", () => {
  it("rounds the wait up to whole minutes, at least one", () => {
    expect(
      rateLimitMessage(
        apiError({ status: 429, code: "RATE_LIMITED", message: "x", retryAfterSeconds: 900 }),
      ),
    ).toBe("Too many lookups, try again in 15 minutes.");
    expect(
      rateLimitMessage(
        apiError({ status: 429, code: "RATE_LIMITED", message: "x", retryAfterSeconds: 30 }),
      ),
    ).toBe("Too many lookups, try again in 1 minute.");
    expect(rateLimitMessage(apiError({ status: 429, code: "RATE_LIMITED", message: "x" }))).toBe(
      "Too many lookups. Try again later.",
    );
  });

  it("is used for a failed lookup as well", () => {
    expect(
      lookupFailureMessage(
        apiError({ status: 429, code: "RATE_LIMITED", message: "x", retryAfterSeconds: 120 }),
      ),
    ).toBe("Too many lookups, try again in 2 minutes.");
  });
});

describe("customer mutation copy", () => {
  it("maps the 422 sub-codes from fieldErrors", () => {
    const error = apiError({
      status: 422,
      code: "BUSINESS_RULE_VIOLATION",
      message: "Business rule",
      fieldErrors: [
        { path: "", code: "customer_archived", message: "Restore the customer before editing it" },
      ],
    });
    expect(businessRuleCode(error)).toBe("customer_archived");
    expect(customerMutationMessage(error)).toBe(
      "This customer is archived. Restore the customer before making changes.",
    );
  });

  it("uses the version-conflict copy for 409 VERSION_CONFLICT", () => {
    const error = apiError({ status: 409, code: "VERSION_CONFLICT", message: "x" });
    expect(customerMutationMessage(error)).toMatch(/changed by someone else/);
  });

  it("falls back to generic copy for anything else", () => {
    expect(customerMutationMessage(new Error("boom"))).toBe("Something went wrong.");
  });
});
