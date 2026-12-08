import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { CUSTOMER_ARCHIVED_MESSAGE } from "@/features/customers/messages";
import {
  ENQUIRY_ARCHIVED_MESSAGE,
  ENQUIRY_VERSION_CONFLICT_MESSAGE,
  enquiryMutationMessage,
  INVALID_TRANSITION_MESSAGE,
} from "./enquiry-messages";

function businessRule(code: string): ApiError {
  return new ApiError({
    status: 422,
    code: "BUSINESS_RULE_VIOLATION",
    message: "Business rule violation",
    fieldErrors: [{ path: "", code, message: "server text" }],
  });
}

describe("enquiry mutation copy", () => {
  it("maps customer_archived to the shared customer copy", () => {
    expect(enquiryMutationMessage(businessRule("customer_archived"))).toBe(
      "This customer is archived. Restore the customer before making changes.",
    );
    expect(enquiryMutationMessage(businessRule("customer_archived"))).toBe(
      CUSTOMER_ARCHIVED_MESSAGE,
    );
  });

  it("maps enquiry_archived, invalid_transition, already_archived and not_archived", () => {
    expect(enquiryMutationMessage(businessRule("enquiry_archived"))).toBe(ENQUIRY_ARCHIVED_MESSAGE);
    expect(enquiryMutationMessage(businessRule("invalid_transition"))).toBe(
      INVALID_TRANSITION_MESSAGE,
    );
    expect(enquiryMutationMessage(businessRule("already_archived"))).toBe(
      "This enquiry is already archived.",
    );
    expect(enquiryMutationMessage(businessRule("not_archived"))).toBe(
      "This enquiry is not archived.",
    );
  });

  it("says the enquiry changed by someone else on a 409 version conflict", () => {
    const conflict = new ApiError({ status: 409, code: "VERSION_CONFLICT", message: "Conflict" });
    expect(enquiryMutationMessage(conflict)).toBe(ENQUIRY_VERSION_CONFLICT_MESSAGE);
    expect(ENQUIRY_VERSION_CONFLICT_MESSAGE).toMatch(/changed by someone else/);
    expect(ENQUIRY_VERSION_CONFLICT_MESSAGE).toMatch(/Reload/);
  });

  it("never shows the server's own text for an unknown business code", () => {
    expect(enquiryMutationMessage(businessRule("something_new"))).not.toContain("server text");
  });
});
