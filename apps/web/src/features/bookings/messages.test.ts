import { describe, expect, it } from "vitest";
import { BOOKING_BUSINESS_RULE_CODES } from "@ghar/contracts";
import { ApiError } from "@/lib/api/errors";
import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import { BOOKING_CONFLICT_MESSAGE, bookingMutationMessage } from "./messages";

function ruleError(code: string, status = 422): ApiError {
  return new ApiError({
    status,
    code: "BUSINESS_RULE_VIOLATION",
    message: "server text",
    fieldErrors: [{ path: "", code, message: "server text" }],
  });
}

describe("booking messages", () => {
  it.each(BOOKING_BUSINESS_RULE_CODES)("has a plain-words message for %s", (code) => {
    const text = bookingMutationMessage(ruleError(code));
    expect(text).not.toBe(GENERIC_ERROR_MESSAGE);
    expect(text).not.toContain("server text");
    expect(text).not.toMatch(/_/);
  });

  it("uses its own copy for a stale version", () => {
    expect(
      bookingMutationMessage(new ApiError({ status: 409, code: "VERSION_CONFLICT", message: "x" })),
    ).toBe(BOOKING_CONFLICT_MESSAGE);
  });

  it("falls back to the generic message for unknown failures", () => {
    expect(bookingMutationMessage(new Error("boom"))).toBe(GENERIC_ERROR_MESSAGE);
  });
});
