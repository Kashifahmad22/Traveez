import { describe, expect, it } from "vitest";
import { PAYMENT_BUSINESS_RULE_CODES } from "@ghar/contracts";
import { ApiError } from "@/lib/api/errors";
import { isValidCalendarDate, todayInIst } from "./dates";
import { createSubmissionKeys } from "./idempotency";
import { isPositivePaise } from "./money";
import { paymentMutationMessage, paymentRuleCode, PAYMENT_FORBIDDEN_MESSAGE } from "./messages";
import {
  buildRecordBody,
  emptyRecordValues,
  recordFormSchema,
  type RecordFormValues,
} from "./record/record-form";
import { buildReturnBody, refundFormSchema, emptyRefundValues } from "./refund/refund-form";
import { canSeePayments } from "./permissions";
import { makeGrantedUser, makeUser } from "@/test/fixtures";

describe("calendar dates", () => {
  it("takes today in India, not UTC: 19:00 UTC on 8 Dec is 9 Dec in IST", () => {
    expect(todayInIst(new Date("2026-12-08T19:00:00.000Z"))).toBe("2026-12-09");
    expect(todayInIst(new Date("2026-12-08T17:00:00.000Z"))).toBe("2026-12-08");
  });

  it("accepts real calendar dates only", () => {
    expect(isValidCalendarDate("2026-12-09")).toBe(true);
    expect(isValidCalendarDate("2024-02-29")).toBe(true);
    expect(isValidCalendarDate("2026-02-30")).toBe(false);
    expect(isValidCalendarDate("2026-13-01")).toBe(false);
    expect(isValidCalendarDate("09/12/2026")).toBe(false);
    expect(isValidCalendarDate("")).toBe(false);
  });
});

describe("submission keys", () => {
  const sequence = () => {
    let n = 0;
    return () => `key-${++n}`;
  };

  it("reuses the key for an identical body (a retry)", () => {
    const keys = createSubmissionKeys(sequence());
    expect(keys.keyFor({ amountPaise: "100" })).toBe("key-1");
    expect(keys.keyFor({ amountPaise: "100" })).toBe("key-1");
  });

  it("issues a new key when the body changes", () => {
    const keys = createSubmissionKeys(sequence());
    expect(keys.keyFor({ amountPaise: "100" })).toBe("key-1");
    expect(keys.keyFor({ amountPaise: "200" })).toBe("key-2");
    expect(keys.keyFor({ amountPaise: "200" })).toBe("key-2");
  });

  it("a new tracker gets a new key", () => {
    expect(createSubmissionKeys(sequence()).keyFor({ a: 1 })).toBe("key-1");
    expect(createSubmissionKeys(sequence()).keyFor({ a: 1 })).toBe("key-1");
    expect(createSubmissionKeys().keyFor({ a: 1 })).not.toBe(
      createSubmissionKeys().keyFor({ a: 1 }),
    );
  });
});

describe("record form", () => {
  const today = "2026-12-09";
  const base = (overrides: Partial<RecordFormValues>): RecordFormValues => ({
    ...emptyRecordValues(today),
    amount: "100",
    method: "UPI",
    ...overrides,
  });

  it("validates the amount in rupees and refuses zero", () => {
    const schema = recordFormSchema(today);
    expect(schema.safeParse(base({ amount: "1,500.50" })).success).toBe(true);
    expect(schema.safeParse(base({ amount: "0.00" })).success).toBe(false);
    expect(schema.safeParse(base({ amount: "-5" })).success).toBe(false);
    expect(schema.safeParse(base({ amount: "1e3" })).success).toBe(false);
  });

  it("builds the paise string without floats, grouping commas removed", () => {
    expect(buildRecordBody(base({ amount: "1,23,456.75" }))).toEqual({
      amountPaise: "12345675",
      method: "UPI",
      status: "RECEIVED",
      paidOn: today,
    });
  });

  it("drops empty optional text instead of sending it", () => {
    const body = buildRecordBody(base({ reference: "   ", note: "" }));
    expect(Object.keys(body)).not.toContain("reference");
    expect(Object.keys(body)).not.toContain("note");
  });

  it("refuses a method outside the contract list", () => {
    expect(recordFormSchema(today).safeParse(base({ method: "" })).success).toBe(false);
    expect(recordFormSchema(today).safeParse(base({ method: "BITCOIN" })).success).toBe(false);
  });
});

describe("refund form", () => {
  const today = "2026-12-09";
  const refundable = "500000";

  it("caps a refund at the server's refundable amount, inclusive", () => {
    const schema = refundFormSchema({ today, refundablePaise: refundable });
    const values = {
      ...emptyRefundValues(today),
      method: "UPI",
      reason: "Customer cancelled",
    };
    expect(schema.safeParse({ ...values, amount: "5,000.00" }).success).toBe(true);
    expect(schema.safeParse({ ...values, amount: "5,000.01" }).success).toBe(false);
  });

  it("does not require an amount for a reversal and builds a reversal body", () => {
    const schema = refundFormSchema({ today, refundablePaise: refundable });
    const values = {
      ...emptyRefundValues(today),
      kind: "REVERSAL" as const,
      reason: "Wrong booking",
    };
    expect(schema.safeParse(values).success).toBe(true);
    expect(buildReturnBody(values)).toEqual({ kind: "REVERSAL", reason: "Wrong booking" });
  });

  it("refuses a returned-on date in the future", () => {
    const schema = refundFormSchema({ today, refundablePaise: refundable });
    const values = {
      ...emptyRefundValues("2026-12-10"),
      amount: "100",
      method: "UPI",
      reason: "Customer cancelled",
    };
    expect(schema.safeParse(values).success).toBe(false);
  });
});

describe("payment messages", () => {
  it("maps every business rule code to plain words (never the server text)", () => {
    for (const code of PAYMENT_BUSINESS_RULE_CODES) {
      const error = new ApiError({
        status: 422,
        code: "BUSINESS_RULE_VIOLATION",
        message: "Server text",
        fieldErrors: [{ path: "", code, message: "server text" }],
      });
      expect(paymentRuleCode(error)).toBe(code);
      const text = paymentMutationMessage(error);
      expect(text).not.toBe("");
      expect(text).not.toContain("server text");
    }
  });

  it("uses the forbidden copy for 403 and a generic line for anything unexpected", () => {
    expect(
      paymentMutationMessage(new ApiError({ status: 403, code: "FORBIDDEN", message: "x" })),
    ).toBe(PAYMENT_FORBIDDEN_MESSAGE);
    expect(
      paymentMutationMessage(
        new ApiError({ status: 500, code: "INTERNAL_ERROR", message: "stack trace" }),
      ),
    ).toBe("Something went wrong.");
  });
});

describe("collection display helpers", () => {
  it("treats only a positive amount as shown", () => {
    expect(isPositivePaise("1")).toBe(true);
    expect(isPositivePaise("0")).toBe(false);
  });
});

describe("payments permission", () => {
  it("needs finance.view and sensitive.customer_payments", () => {
    expect(canSeePayments(makeUser())).toBe(true);
    expect(canSeePayments(makeGrantedUser(["finance.view"]))).toBe(false);
    expect(
      canSeePayments(
        makeGrantedUser(["finance.view"], { sensitive: ["sensitive.customer_payments"] }),
      ),
    ).toBe(true);
    expect(
      canSeePayments(makeGrantedUser([], { sensitive: ["sensitive.customer_payments"] })),
    ).toBe(false);
  });
});
