/**
 * FIN-004-BE pure invoice and credit note rules (D-092), with worked examples.
 *
 * Example invoice (paise): L1 taxable 100000 with CGST 2500 and SGST 2500 (total 105000); L2 taxable 50000 with
 * IGST 2500 (total 52500). Invoice total 157500, taxable 150000, tax 7500.
 */
import { describe, expect, it } from "vitest";
import type { IssueCreditNoteRequest, IssueInvoiceRequest } from "@ghar/contracts";
import {
  creditLinesOf,
  creditNoteIsDraft,
  creditNoteRequestHash,
  creditNoteTitleOf,
  creditedPartsByLine,
  invoiceRequestHash,
  invoiceTitleOf,
  remainingPartsOf,
  shareParts,
  statusOf,
  sumOf,
  taxSummaryOf,
  type InvoiceLineAmounts,
} from "../src/invoices/invoice-rules";

const L1: InvoiceLineAmounts = {
  id: "line-1",
  taxablePaise: 100000n,
  tax: [
    { component: "CGST", rateBps: 250, amountPaise: 2500n },
    { component: "SGST", rateBps: 250, amountPaise: 2500n },
  ],
};
const L2: InvoiceLineAmounts = {
  id: "line-2",
  taxablePaise: 50000n,
  tax: [{ component: "IGST", rateBps: 500, amountPaise: 2500n }],
};
const LINES = [L1, L2];
const TOTAL = 157500n;

describe("invoice totals and tax summary", () => {
  it("groups the tax by component and rate, the taxable value of each line that carries it", () => {
    expect(taxSummaryOf(LINES)).toEqual([
      { component: "CGST", rateBps: 250, taxablePaise: 100000n, amountPaise: 2500n },
      { component: "SGST", rateBps: 250, taxablePaise: 100000n, amountPaise: 2500n },
      { component: "IGST", rateBps: 500, taxablePaise: 50000n, amountPaise: 2500n },
    ]);
  });

  it("sums to the invoice total: 105000 + 52500 = 157500", () => {
    const totals = LINES.map((l) => l.taxablePaise + sumOf(l.tax.map((t) => t.amountPaise)));
    expect(sumOf(totals)).toBe(TOTAL);
  });

  it("status: ISSUED with nothing credited, PARTIALLY_CREDITED in between, CREDITED at zero balance", () => {
    expect(statusOf(TOTAL, 0n)).toBe("ISSUED");
    expect(statusOf(TOTAL, 52500n)).toBe("PARTIALLY_CREDITED");
    expect(statusOf(TOTAL, TOTAL)).toBe("CREDITED");
  });
});

describe("credit notes: worked split (allocateAcross over the remaining parts)", () => {
  it("a FULL note with nothing credited takes every line and component: 157500", () => {
    const credited = creditedPartsByLine(LINES, []);
    const remaining = remainingPartsOf(LINES, credited);
    const lines = creditLinesOf(LINES, shareParts("FULL", TOTAL, remaining));
    expect(lines.map((l) => l.totalPaise)).toEqual([105000n, 52500n]);
    expect(sumOf(lines.map((l) => l.totalPaise))).toBe(TOTAL);
    expect(lines[0]?.tax.map((t) => t.amountPaise)).toEqual([2500n, 2500n]);
  });

  it("a PARTIAL note of 52500: line 1 gets 35000, line 2 gets 17500 (exact proportion)", () => {
    const credited = creditedPartsByLine(LINES, []);
    const remaining = remainingPartsOf(LINES, credited);
    const shares = shareParts("PARTIAL", 52500n, remaining);
    // Line 1 (parts 100000, 2500, 2500; row 105000): 35000 → [33334, 833, 833] (largest remainder, ties by position).
    // Line 2 (parts 50000, 2500; row 52500): 17500 → [16667, 833].
    expect(shares).toEqual([
      [33334n, 833n, 833n],
      [16667n, 833n],
    ]);
    const lines = creditLinesOf(LINES, shares);
    expect(lines.map((l) => l.totalPaise)).toEqual([35000n, 17500n]);
    expect(sumOf(lines.map((l) => l.totalPaise))).toBe(52500n);
  });

  it("after a partial note, a FULL note takes exactly the remaining parts (sums exact to the paisa)", () => {
    const first = creditLinesOf(
      LINES,
      shareParts("PARTIAL", 52500n, remainingPartsOf(LINES, creditedPartsByLine(LINES, []))),
    );
    const credited = creditedPartsByLine(LINES, [first]);
    const remaining = remainingPartsOf(LINES, credited);
    expect(remaining).toEqual([
      [66666n, 1667n, 1667n],
      [33333n, 1667n],
    ]);
    const second = creditLinesOf(LINES, shareParts("FULL", 105000n, remaining));
    expect(sumOf(second.map((l) => l.totalPaise))).toBe(105000n);
    const all = creditedPartsByLine(LINES, [first, second]);
    expect(remainingPartsOf(LINES, all).every((r) => r.every((v) => v === 0n))).toBe(true);
  });

  it("every partial split sums to the amount, no part is negative and no part exceeds what it holds", () => {
    const amounts = [1n, 2n, 999n, 52500n, 104999n, 157500n];
    for (const amount of amounts) {
      const remaining = remainingPartsOf(LINES, creditedPartsByLine(LINES, []));
      const shares = shareParts("PARTIAL", amount, remaining);
      expect(sumOf(shares.flat())).toBe(amount);
      shares.forEach((row, i) =>
        row.forEach((v, j) => {
          expect(v >= 0n).toBe(true);
          expect(v <= (remaining[i]?.[j] ?? 0n)).toBe(true);
        }),
      );
    }
  });

  it("a line with nothing left is left out of the note", () => {
    const first = creditLinesOf(
      LINES,
      shareParts("FULL", 0n, [
        [105000n, 2500n, 2500n],
        [0n, 0n],
      ]),
    );
    expect(first.map((l) => l.invoiceLineId)).toEqual(["line-1"]);
  });

  it("a credited line that is over-credited is refused (defence against a bad remaining)", () => {
    const over = [{ invoiceLineId: "line-1", taxablePaise: 200000n, tax: L1.tax }];
    expect(() => remainingPartsOf(LINES, creditedPartsByLine(LINES, [over]))).toThrow(
      /credited more/,
    );
  });
});

describe("request hashes and titles", () => {
  const body: IssueInvoiceRequest = {
    idempotencyKey: "0196a7a1-0000-7000-8000-000000000001",
    invoiceDate: "2026-12-20",
  };

  it("the invoice hash ignores the key and changes with the booking or the date", () => {
    const same = invoiceRequestHash("b1", {
      ...body,
      idempotencyKey: "0196a7a1-0000-7000-8000-000000000002",
    });
    expect(same).toBe(invoiceRequestHash("b1", body));
    expect(invoiceRequestHash("b2", body)).not.toBe(invoiceRequestHash("b1", body));
    expect(invoiceRequestHash("b1", { ...body, invoiceDate: "2026-12-21" })).not.toBe(
      invoiceRequestHash("b1", body),
    );
    expect(invoiceRequestHash("b1", body)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("the credit note hash changes with the kind, amount and reason", () => {
    const full: IssueCreditNoteRequest = {
      idempotencyKey: "0196a7a1-0000-7000-8000-000000000003",
      kind: "FULL",
      reason: "Client cancelled",
    };
    const partial: IssueCreditNoteRequest = {
      idempotencyKey: full.idempotencyKey,
      kind: "PARTIAL",
      amountPaise: "1000",
      reason: "Client cancelled",
    };
    expect(creditNoteRequestHash("i1", full)).not.toBe(creditNoteRequestHash("i1", partial));
    expect(creditNoteRequestHash("i1", partial)).not.toBe(
      creditNoteRequestHash("i1", { ...partial, amountPaise: "1001" }),
    );
    expect(creditNoteRequestHash("i1", full)).toBe(creditNoteRequestHash("i1", { ...full }));
  });

  it("titles follow the draft flag; a credit note is a draft when its number has the D prefix", () => {
    expect(invoiceTitleOf(true)).toBe("Draft invoice — not a tax invoice");
    expect(invoiceTitleOf(false)).toBe("Tax invoice");
    expect(creditNoteIsDraft("DCN/2026-27/0001")).toBe(true);
    expect(creditNoteIsDraft("CN/2026-27/0001")).toBe(false);
    expect(creditNoteTitleOf("DCN/2026-27/0001")).toBe("Draft credit note — not a tax document");
    expect(creditNoteTitleOf("CN/2026-27/0001")).toBe("Credit note");
  });
});
