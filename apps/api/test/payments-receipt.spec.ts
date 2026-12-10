/**
 * Receipt HTML and replay checks of customer payments (FIN-001-BE, D-079). Pure functions: no database.
 */
import type { ReceiptSnapshot } from "@ghar/contracts";
import { describe, expect, it } from "vitest";
import { receiptFileName, receiptFooter, receiptHtml } from "../src/payments/receipt-template";
import {
  submittedStatusOf,
  samePaymentRequest,
  sameReturnRequest,
} from "../src/payments/payment-views";

const snapshot = (extra: Partial<ReceiptSnapshot> = {}): ReceiptSnapshot => ({
  receiptNumber: "R-2026-0007",
  issuedAt: "2026-12-09T10:30:00.000Z",
  organization: { legalName: "Ghar Beyond Pvt Ltd", tradeName: "Ghar Beyond" },
  customerName: "Asha <script>alert(1)</script> & Co",
  bookingNumber: "B-2026-0003",
  amountPaise: "12345678",
  method: "UPI",
  receivedOn: "2026-12-09",
  reference: 'UTR 4417 "A"',
  recordedByName: "Accounts O'Brien",
  ...extra,
});

describe("receiptHtml", () => {
  it("shows the title, the not-a-tax-invoice line, the number, booking and amount in en-IN grouping", () => {
    const html = receiptHtml(snapshot());
    expect(html).toContain("<h1>Payment receipt</h1>");
    expect(html).toContain("This is a payment receipt, not a tax invoice.");
    expect(html).toContain("R-2026-0007");
    expect(html).toContain("B-2026-0003");
    expect(html).toContain("1,23,456.78");
    expect(html).toContain("UPI");
    expect(html).toContain("9 Dec 2026");
  });

  it("carries no GSTIN, registration or address field (a receipt is not a tax invoice)", () => {
    const html = receiptHtml(snapshot());
    expect(html).not.toMatch(/GSTIN/i);
    expect(html).not.toMatch(/registration/i);
    expect(html).not.toMatch(/address/i);
    expect(html).not.toMatch(/\bGST\b/);
  });

  it("escapes every customer and organisation value (no raw markup from data)", () => {
    const html = receiptHtml(snapshot());
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("Asha &lt;script&gt;alert(1)&lt;/script&gt; &amp; Co");
    expect(html).toContain("UTR 4417 &quot;A&quot;");
    expect(html).toContain("Accounts O&#39;Brien");
  });

  it("prints nothing for an absent reference and never prints null or undefined", () => {
    const html = receiptHtml(
      snapshot({ reference: null, organization: { legalName: "Ghar Beyond", tradeName: null } }),
    );
    expect(html).not.toContain("Reference");
    expect(html).not.toMatch(/\bnull\b|\bundefined\b/);
  });

  it("shows the legal name under the trade name only when they differ", () => {
    expect(receiptHtml(snapshot())).toContain("Ghar Beyond Pvt Ltd");
    const same = receiptHtml(
      snapshot({ organization: { legalName: "Ghar Beyond", tradeName: "Ghar Beyond" } }),
    );
    expect(same.match(/Ghar Beyond</g)?.length ?? 0).toBeGreaterThan(0);
    expect(same).not.toContain('class="legal"');
  });

  it("uses the snapshot only: the same snapshot always gives the same document", () => {
    expect(receiptHtml(snapshot())).toBe(receiptHtml(snapshot()));
  });

  it("the footer carries the escaped receipt number and the not-a-tax-invoice wording", () => {
    const footer = receiptFooter(snapshot({ receiptNumber: "R-2026-0007" }));
    expect(footer).toContain("R-2026-0007");
    expect(footer).toContain("not a tax invoice");
    expect(footer).toContain('class="pageNumber"');
  });

  it("names the file after the receipt number", () => {
    expect(receiptFileName("R-2026-0007")).toBe("receipt-R-2026-0007.pdf");
  });
});

describe("replay checks (idempotency)", () => {
  const base = {
    bookingId: "b1",
    amountPaise: 500000n,
    method: "CASH" as const,
    paidOn: new Date("2026-12-08T00:00:00.000Z"),
    reference: null,
    note: null,
    recordedAt: new Date("2026-12-08T10:00:00.000Z"),
  };
  const body = {
    amountPaise: "500000",
    method: "CASH" as const,
    paidOn: "2026-12-08",
    status: "RECEIVED" as const,
  };

  it("a directly received row was submitted RECEIVED; a confirmed row was submitted PENDING", () => {
    const direct = { ...base, status: "RECEIVED" as const, confirmedAt: base.recordedAt };
    expect(submittedStatusOf(direct)).toBe("RECEIVED");
    const confirmed = {
      ...base,
      status: "RECEIVED" as const,
      confirmedAt: new Date("2026-12-09T10:00:00.000Z"),
    };
    expect(submittedStatusOf(confirmed)).toBe("PENDING");
    expect(submittedStatusOf({ ...base, status: "PENDING", confirmedAt: null })).toBe("PENDING");
    expect(submittedStatusOf({ ...base, status: "FAILED", confirmedAt: null })).toBe("PENDING");
  });

  it("the same body replays a stored payment; any changed field does not", () => {
    const row = { ...base, status: "RECEIVED" as const, confirmedAt: base.recordedAt };
    expect(samePaymentRequest(row, body, "b1")).toBe(true);
    expect(samePaymentRequest(row, { ...body, amountPaise: "500001" }, "b1")).toBe(false);
    expect(samePaymentRequest(row, { ...body, method: "UPI" }, "b1")).toBe(false);
    expect(samePaymentRequest(row, { ...body, paidOn: "2026-12-07" }, "b1")).toBe(false);
    expect(samePaymentRequest(row, { ...body, status: "PENDING" }, "b1")).toBe(false);
    expect(samePaymentRequest(row, { ...body, reference: "X" }, "b1")).toBe(false);
    expect(samePaymentRequest(row, body, "other-booking")).toBe(false);
  });

  it("a confirmed PENDING submit still replays as PENDING", () => {
    const confirmed = {
      ...base,
      status: "RECEIVED" as const,
      confirmedAt: new Date("2026-12-09T10:00:00.000Z"),
    };
    expect(samePaymentRequest(confirmed, { ...body, status: "PENDING" }, "b1")).toBe(true);
    expect(samePaymentRequest(confirmed, body, "b1")).toBe(false);
  });

  it("a return replays only with the same kind, amount, date, reference and reason", () => {
    const refund = {
      paymentId: "p1",
      kind: "REFUND" as const,
      amountPaise: 100n,
      method: "BANK_TRANSFER" as const,
      returnedOn: new Date("2026-12-09T00:00:00.000Z"),
      reference: null,
      reason: "Customer cancelled a night",
    };
    const req = {
      kind: "REFUND" as const,
      amountPaise: "100",
      method: "BANK_TRANSFER" as const,
      returnedOn: "2026-12-09",
      reason: "Customer cancelled a night",
    };
    expect(sameReturnRequest(refund, req, "p1", 500n)).toBe(true);
    expect(sameReturnRequest(refund, { ...req, amountPaise: "101" }, "p1", 500n)).toBe(false);
    expect(sameReturnRequest(refund, req, "p2", 500n)).toBe(false);
    expect(sameReturnRequest(refund, { ...req, reason: "Other reason" }, "p1", 500n)).toBe(false);
  });

  it("a reversal replays against the whole payment amount", () => {
    const reversal = {
      paymentId: "p1",
      kind: "REVERSAL" as const,
      amountPaise: 500n,
      method: null,
      returnedOn: null,
      reference: null,
      reason: "Entered against the wrong booking",
    };
    const req = { kind: "REVERSAL" as const, reason: "Entered against the wrong booking" };
    expect(sameReturnRequest(reversal, req, "p1", 500n)).toBe(true);
    expect(sameReturnRequest(reversal, req, "p1", 600n)).toBe(false);
  });
});
