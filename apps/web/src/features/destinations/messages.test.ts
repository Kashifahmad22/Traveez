import { DESTINATIONS_BUSINESS_RULE_CODES } from "@ghar/contracts";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/errors";
import {
  DESTINATION_RELOAD_MESSAGE,
  DESTINATION_RULE_MESSAGES,
  destinationMutationMessage,
  destinationRuleCode,
} from "./messages";

function ruleError(code: string, status = 422) {
  return new ApiError({
    status,
    code: "BUSINESS_RULE_VIOLATION",
    message: "Refused",
    fieldErrors: [{ path: "name", code, message: "Refused" }],
  });
}

describe("destination messages", () => {
  it("has copy for every SUP-4 business-rule code", () => {
    for (const code of DESTINATIONS_BUSINESS_RULE_CODES) {
      expect(DESTINATION_RULE_MESSAGES[code].length).toBeGreaterThan(10);
    }
    expect(Object.keys(DESTINATION_RULE_MESSAGES).sort()).toEqual(
      [...DESTINATIONS_BUSINESS_RULE_CODES].sort(),
    );
  });

  it("shows the friendly copy for a 422 rule code", () => {
    expect(destinationMutationMessage(ruleError("duplicate_name"))).toBe(
      DESTINATION_RULE_MESSAGES.duplicate_name,
    );
    expect(destinationMutationMessage(ruleError("has_active_children"))).toBe(
      DESTINATION_RULE_MESSAGES.has_active_children,
    );
  });

  it("asks for a reload on a stale record (409)", () => {
    const stale = new ApiError({ status: 409, code: "VERSION_CONFLICT", message: "Stale" });
    expect(destinationMutationMessage(stale)).toBe(DESTINATION_RELOAD_MESSAGE);
  });

  it("leaves unknown codes to the shared copy", () => {
    const other = new ApiError({ status: 500, code: "NOT_FOUND", message: "x" });
    expect(destinationRuleCode(other)).toBeUndefined();
    expect(destinationMutationMessage(other)).not.toBe(DESTINATION_RELOAD_MESSAGE);
  });
});
