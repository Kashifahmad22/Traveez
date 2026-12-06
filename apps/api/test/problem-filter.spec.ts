/**
 * CRM-1 problem bodies: 409 DUPLICATE_RECORD (D-062) and 422 BUSINESS_RULE_VIOLATION (D-063) are
 * produced by the global filter and match the contract schemas exactly.
 */
import type { ArgumentsHost } from "@nestjs/common";
import { duplicateCustomerErrorSchema, problemSchema } from "@ghar/contracts";
import { describe, expect, it } from "vitest";
import { BusinessRuleException, DuplicateRecordException } from "../src/access/exceptions";
import { ProblemFilter } from "../src/common/problem.filter";

function run(exception: unknown) {
  const sent: { status?: number; body?: unknown; headers: Record<string, string> } = {
    headers: {},
  };
  const res = {
    status(code: number) {
      sent.status = code;
      return res;
    },
    setHeader(k: string, v: string) {
      sent.headers[k.toLowerCase()] = v;
    },
    end(body: string) {
      sent.body = JSON.parse(body);
    },
  };
  const host = {
    switchToHttp: () => ({ getRequest: () => ({ id: "req-1" }), getResponse: () => res }),
  } as unknown as ArgumentsHost;
  new ProblemFilter().catch(exception, host);
  return sent;
}

const EXISTING = "0193a9f2-6c1e-7b3a-9f00-00000000aa01";

describe("CRM-1 problem bodies", () => {
  it("DuplicateRecordException → 409 DUPLICATE_RECORD with field errors and optional existingId", () => {
    const fieldErrors = [
      { path: "alternatePhones.1", code: "phone_in_use", message: "This number is in use" },
    ];
    const withId = run(new DuplicateRecordException(fieldErrors, EXISTING));
    expect(withId.status).toBe(409);
    expect(duplicateCustomerErrorSchema.parse(withId.body)).toMatchObject({
      code: "DUPLICATE_RECORD",
      existingId: EXISTING,
      fieldErrors,
    });

    const withoutId = run(new DuplicateRecordException(fieldErrors));
    expect(withoutId.status).toBe(409);
    expect(duplicateCustomerErrorSchema.parse(withoutId.body)).not.toHaveProperty("existingId");
  });

  it("BusinessRuleException → 422 BUSINESS_RULE_VIOLATION with field errors", () => {
    const fieldErrors = [
      { path: "", code: "requester_scope_insufficient", message: "Cannot be granted" },
    ];
    const sent = run(new BusinessRuleException(fieldErrors));
    expect(sent.status).toBe(422);
    expect(problemSchema.parse(sent.body)).toMatchObject({
      code: "BUSINESS_RULE_VIOLATION",
      fieldErrors,
    });
  });
});
