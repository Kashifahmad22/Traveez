import { describe, expect, it } from "vitest";
import { INVOICE_BUSINESS_RULE_CODES } from "@ghar/contracts";
import { ApiError } from "@/lib/api/errors";
import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import {
  buildBillingAddress,
  buildCreditNoteBody,
  buildIssueInvoiceBody,
  creditNoteFormSchema,
  emptyCreditNoteValues,
  emptyIssueInvoiceValues,
  issueInvoiceFormSchema,
} from "./forms";
import {
  INVOICE_ACCESS_MESSAGE,
  INVOICE_CONFLICT_MESSAGE,
  INVOICE_FORBIDDEN_MESSAGE,
  INVOICE_NOT_FOUND_MESSAGE,
  invoiceWriteMessage,
  invoiceReadMessage,
} from "./messages";
import { documentPdfFileName } from "./pdf";
import { stateLabel } from "./state-codes";

const TODAY = "2026-12-23";

function apiError(init: Partial<ConstructorParameters<typeof ApiError>[0]> & { status: number }) {
  return new ApiError({ code: "BUSINESS_RULE_VIOLATION", message: "x", ...init });
}

describe("invoice request bodies", () => {
  it("omits the address when none is typed", () => {
    expect(buildIssueInvoiceBody(emptyIssueInvoiceValues(TODAY))).toEqual({ invoiceDate: TODAY });
    expect(buildBillingAddress(emptyIssueInvoiceValues(TODAY))).toBeUndefined();
  });

  it("trims the address and leaves out empty optional parts", () => {
    expect(
      buildIssueInvoiceBody({
        invoiceDate: TODAY,
        line1: "  12 MG Road ",
        line2: " ",
        city: "Pune",
        stateCode: "27",
        pincode: "411001",
      }),
    ).toEqual({
      invoiceDate: TODAY,
      billingAddress: { line1: "12 MG Road", city: "Pune", stateCode: "27", pincode: "411001" },
    });
  });

  it("requires line 1, city and PIN once any address part is typed", () => {
    const schema = issueInvoiceFormSchema(TODAY);
    const result = schema.safeParse({ ...emptyIssueInvoiceValues(TODAY), stateCode: "27" });
    expect(result.success).toBe(false);
    const messages = result.success ? [] : result.error.issues.map((i) => i.message);
    expect(messages).toEqual(
      expect.arrayContaining([
        "Enter the address line 1.",
        "Enter the city.",
        "PIN code is 6 digits.",
      ]),
    );
    expect(schema.safeParse(emptyIssueInvoiceValues(TODAY)).success).toBe(true);
  });

  it("rejects a future invoice date", () => {
    const result = issueInvoiceFormSchema(TODAY).safeParse({
      ...emptyIssueInvoiceValues(TODAY),
      invoiceDate: "2026-12-24",
    });
    expect(result.success).toBe(false);
  });

  it("sends FULL without an amount and PARTIAL with integer paise text", () => {
    const full = buildCreditNoteBody({ ...emptyCreditNoteValues(TODAY), reason: " Cancelled " });
    expect(full).toEqual({ kind: "FULL", noteDate: TODAY, reason: "Cancelled" });
    const part = buildCreditNoteBody({
      kind: "PARTIAL",
      amount: "1,000.50",
      noteDate: TODAY,
      reason: "One night",
    });
    expect(part).toEqual({
      kind: "PARTIAL",
      amountPaise: "100050",
      noteDate: TODAY,
      reason: "One night",
    });
  });

  it("checks the reason length and the partial amount, not the full note's amount", () => {
    const schema = creditNoteFormSchema(TODAY);
    expect(
      schema.safeParse({ kind: "FULL", amount: "", noteDate: TODAY, reason: "abcd" }).success,
    ).toBe(false);
    expect(
      schema.safeParse({ kind: "FULL", amount: "", noteDate: TODAY, reason: "abcde" }).success,
    ).toBe(true);
    expect(
      schema.safeParse({ kind: "PARTIAL", amount: "", noteDate: TODAY, reason: "abcde" }).success,
    ).toBe(false);
    expect(
      schema.safeParse({ kind: "PARTIAL", amount: "12.5", noteDate: TODAY, reason: "abcde" })
        .success,
    ).toBe(true);
  });
});

describe("invoice messages", () => {
  it("maps every business rule code to its own plain-words copy", () => {
    const copies = INVOICE_BUSINESS_RULE_CODES.map((code) =>
      invoiceWriteMessage(
        apiError({ status: 422, fieldErrors: [{ path: "", code, message: "server text" }] }),
      ),
    );
    for (const copy of copies) {
      expect(copy).not.toBe(GENERIC_ERROR_MESSAGE);
      expect(copy).not.toContain("server text");
    }
    expect(new Set(copies).size).toBe(INVOICE_BUSINESS_RULE_CODES.length);
  });

  it("maps 403 naming the customer payments key, other 403s, 404, 409 and network errors", () => {
    expect(
      invoiceWriteMessage(
        apiError({ status: 403, requiredPermission: "sensitive.customer_payments" }),
      ),
    ).toBe(INVOICE_ACCESS_MESSAGE);
    expect(
      invoiceWriteMessage(apiError({ status: 403, requiredPermission: "finance.approve" })),
    ).toBe(INVOICE_FORBIDDEN_MESSAGE);
    expect(invoiceWriteMessage(apiError({ status: 404 }))).toBe(INVOICE_NOT_FOUND_MESSAGE);
    expect(invoiceWriteMessage(apiError({ status: 409, code: "IDEMPOTENCY_CONFLICT" }))).toBe(
      INVOICE_CONFLICT_MESSAGE,
    );
    expect(
      invoiceWriteMessage(
        apiError({ status: 0, code: "NETWORK_ERROR", message: "Cannot reach the server." }),
      ),
    ).toBe("Cannot reach the server.");
    expect(invoiceWriteMessage(apiError({ status: 500, code: "INTERNAL_ERROR" }))).toBe(
      GENERIC_ERROR_MESSAGE,
    );
    expect(invoiceWriteMessage(new Error("boom"))).toBe(GENERIC_ERROR_MESSAGE);
  });

  it("shows the access copy for a refused read that names the key", () => {
    expect(
      invoiceReadMessage(
        apiError({ status: 403, requiredPermission: "sensitive.customer_payments" }),
      ),
    ).toBe(INVOICE_ACCESS_MESSAGE);
  });
});

describe("display helpers", () => {
  it("names a PDF after the server's number", () => {
    expect(documentPdfFileName("DINV/2026-27/0001")).toBe("DINV-2026-27-0001.pdf");
    expect(documentPdfFileName("DCN/2026-27/0012")).toBe("DCN-2026-27-0012.pdf");
  });

  it("labels a state code from the list, or shows the bare code", () => {
    expect(stateLabel("27")).toBe("27 Maharashtra");
    expect(stateLabel("99")).toBe("99");
    expect(stateLabel(null)).toBe("—");
  });
});
