/**
 * FIN-005-BE (D-093) row mapping, pure: the worked examples of the four registers. Money is integer paise or minor
 * units; a credit note, refund, reversal or supplier payment reversal is negative in every amount column; GST
 * components are summed per document from its lines; the order is date, number, id.
 */
import { FINANCE_EXPORT_COLUMNS, toCsv } from "@ghar/contracts";
import { describe, expect, it } from "vitest";
import {
  type KeyedRow,
  gstTotalsOf,
  orderedCells,
  purchaseRow,
  receiptRow,
  registerCsv,
  salesRow,
  supplierPaymentRow,
} from "../src/finance-exports/finance-export-rows";

const BUYER = { name: "Asha Traders", gstin: null, stateCode: "07" };

describe("GST totals of a document (summed from its lines)", () => {
  it("worked example: two lines of an intrastate invoice", () => {
    const lines = [
      {
        tax: [
          { component: "CGST", rateBps: 900, amountPaise: "9000" },
          { component: "SGST", rateBps: 900, amountPaise: "9000" },
        ],
      },
      {
        tax: [
          { component: "CGST", rateBps: 900, amountPaise: "4500" },
          { component: "SGST", rateBps: 900, amountPaise: "4500" },
        ],
      },
    ];
    expect(gstTotalsOf(lines)).toEqual({ cgst: 13500n, sgst: 13500n, igst: 0n });
  });

  it("an interstate line carries IGST only", () => {
    expect(
      gstTotalsOf([{ tax: [{ component: "IGST", rateBps: 1800, amountPaise: "1800" }] }]),
    ).toEqual({ cgst: 0n, sgst: 0n, igst: 1800n });
  });
});

describe("sales register rows", () => {
  it("worked example: an invoice of 1,770.00 (taxable 1,500.00, CGST and SGST 135.00 each)", () => {
    const row = salesRow({
      kind: "INVOICE",
      id: "inv-1",
      number: "DINV/2026-27/0001",
      date: "2026-06-03",
      draft: true,
      originalInvoice: null,
      bookingNumber: "BK-0001",
      buyer: BUYER,
      placeOfSupply: "07",
      taxablePaise: 150000n,
      totalPaise: 177000n,
      lines: [
        {
          tax: [
            { component: "CGST", rateBps: 900, amountPaise: "9000" },
            { component: "SGST", rateBps: 900, amountPaise: "9000" },
          ],
        },
        {
          tax: [
            { component: "CGST", rateBps: 900, amountPaise: "4500" },
            { component: "SGST", rateBps: 900, amountPaise: "4500" },
          ],
        },
      ],
    });
    expect(row.cells).toEqual([
      "INVOICE",
      "DINV/2026-27/0001",
      "2026-06-03",
      true,
      null,
      "BK-0001",
      "Asha Traders",
      null,
      "07",
      "07",
      "1500.00",
      "135.00",
      "135.00",
      "0.00",
      "1770.00",
    ]);
  });

  it("worked example: a partial credit note of 118.00 is negated and names its invoice", () => {
    const row = salesRow({
      kind: "CREDIT_NOTE",
      id: "cn-1",
      number: "DCN/2026-27/0001",
      date: "2026-06-10",
      draft: true,
      originalInvoice: "DINV/2026-27/0001",
      bookingNumber: "BK-0001",
      buyer: BUYER,
      placeOfSupply: "07",
      taxablePaise: 10000n,
      totalPaise: 11800n,
      lines: [
        {
          tax: [
            { component: "CGST", rateBps: 900, amountPaise: "900" },
            { component: "SGST", rateBps: 900, amountPaise: "900" },
          ],
        },
      ],
    });
    expect(row.cells.slice(10)).toEqual(["-100.00", "-9.00", "-9.00", "0.00", "-118.00"]);
    expect(row.cells[4]).toBe("DINV/2026-27/0001");
  });
});

describe("receipts register rows", () => {
  const base = {
    id: "p-1",
    receiptNumber: "R-2026-0001",
    date: "2026-06-05",
    bookingNumber: "BK-0001",
    customerName: "Asha Traders",
    method: "UPI",
    reference: "UTR-1",
  };

  it("a receipt is positive; a refund and a reversal are negative", () => {
    expect(receiptRow({ ...base, recordType: "RECEIPT", amountPaise: 500000n }).cells[7]).toBe(
      "5000.00",
    );
    expect(
      receiptRow({ ...base, recordType: "REFUND", amountPaise: 100000n, date: "2026-06-12" }).cells,
    ).toEqual([
      "REFUND",
      "R-2026-0001",
      "2026-06-12",
      "BK-0001",
      "Asha Traders",
      "UPI",
      "UTR-1",
      "-1000.00",
    ]);
    expect(receiptRow({ ...base, recordType: "REVERSAL", amountPaise: 500000n }).cells[7]).toBe(
      "-5000.00",
    );
  });
});

describe("purchase register rows", () => {
  const bill = {
    id: "b-1",
    supplierName: "Fin Palm supplier",
    supplierCategory: "HOTEL",
    billNo: "INV-1",
    billDate: "2026-06-08",
    dueDate: null,
    itcEligible: true,
    status: "PARTIALLY_PAID",
    settledMinor: 102000n,
    outstandingMinor: 16000n,
    bookingNumber: null,
  };

  it("an INR bill: GST in rupees and paise; amounts with the INR exponent", () => {
    expect(
      purchaseRow({ ...bill, currency: "INR", amountMinor: 118000n, gstMinor: 18000n }).cells,
    ).toEqual([
      "Fin Palm supplier",
      "HOTEL",
      "INV-1",
      "2026-06-08",
      null,
      "INR",
      "1180.00",
      "180.00",
      true,
      "PARTIALLY_PAID",
      "1020.00",
      "160.00",
      null,
    ]);
  });

  it("a THB bill: the bill currency, its exponent, and no GST column", () => {
    const row = purchaseRow({
      ...bill,
      id: "b-2",
      billNo: "THB-7",
      currency: "THB",
      amountMinor: 50000n,
      gstMinor: null,
      itcEligible: false,
      status: "UNPAID",
      settledMinor: 0n,
      outstandingMinor: 50000n,
    });
    expect(row.cells.slice(5, 12)).toEqual([
      "THB",
      "500.00",
      null,
      false,
      "UNPAID",
      "0.00",
      "500.00",
    ]);
  });

  it("a three-decimal currency keeps its exponent (KWD: 1.234)", () => {
    const row = purchaseRow({
      ...bill,
      currency: "KWD",
      amountMinor: 1234n,
      gstMinor: null,
      settledMinor: 0n,
      outstandingMinor: 1234n,
    });
    expect(row.cells[6]).toBe("1.234");
  });
});

describe("supplier payments register rows", () => {
  const payment = {
    id: "sp-1",
    date: "2026-06-10",
    supplierName: "Fin Palm supplier",
    billNo: "INV-1",
    method: "BANK_TRANSFER",
    reference: "UTR-9",
    currency: "INR",
    amountMinor: 100000n,
    tdsMinor: 2000n,
    inrPaise: null,
  };

  it("a payment with TDS: TDS recorded as given, INR paid empty for an INR bill", () => {
    expect(supplierPaymentRow({ ...payment, recordType: "PAYMENT" }).cells).toEqual([
      "PAYMENT",
      "2026-06-10",
      "Fin Palm supplier",
      "INV-1",
      "BANK_TRANSFER",
      "UTR-9",
      "INR",
      "1000.00",
      "20.00",
      null,
    ]);
  });

  it("a reversal is negative in amount, TDS and INR paid", () => {
    const row = supplierPaymentRow({
      ...payment,
      id: "rv-1",
      recordType: "REVERSAL",
      date: "2026-06-17",
      amountMinor: 50000n,
      tdsMinor: 0n,
      currency: "THB",
      inrPaise: 150000n,
    });
    expect(row.cells.slice(7)).toEqual(["-500.00", "0.00", "-1500.00"]);
  });
});

describe("row order and the file", () => {
  const r = (date: string, number: string, id: string): KeyedRow => ({
    date,
    number,
    id,
    cells: [id],
  });

  it("orders by date, then number, then id", () => {
    const cells = orderedCells([
      r("2026-06-02", "A", "x"),
      r("2026-06-01", "B", "z"),
      r("2026-06-01", "A", "y"),
      r("2026-06-01", "A", "w"),
    ]);
    expect(cells.map((c) => c[0])).toEqual(["w", "y", "z", "x"]);
  });

  it("the file starts with the BOM, the contract header, then CRLF rows", () => {
    const csv = registerCsv("purchase-register", []);
    expect(csv).toBe(`\uFEFF${FINANCE_EXPORT_COLUMNS["purchase-register"].join(",")}\r\n`);
    const withRow = toCsv(["a", "b"], [["1", "2"]]);
    expect(withRow.endsWith("\r\n")).toBe(true);
  });
});
