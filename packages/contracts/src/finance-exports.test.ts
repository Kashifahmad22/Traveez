import { describe, expect, it } from "vitest";
import { AUDIT_ACTIONS } from "./admin.js";
import { minorToDecimalText } from "./csv.js";
import {
  FINANCE_EXPORT_COLUMNS,
  FINANCE_EXPORT_ROUTES,
  FINANCE_EXPORT_SENSITIVE_KEY,
  FINANCE_REGISTERS,
  financeExportFileName,
  financeExportQuerySchema,
} from "./finance-exports.js";

describe("minorToDecimalText (bigint only)", () => {
  it("uses the currency exponent", () => {
    expect(minorToDecimalText(123456n, 2)).toBe("1234.56");
    expect(minorToDecimalText(-5n, 2)).toBe("-0.05");
    expect(minorToDecimalText(1234n, 0)).toBe("1234");
    expect(minorToDecimalText(1234n, 3)).toBe("1.234");
    expect(() => minorToDecimalText(1n, -1)).toThrow();
  });
});

describe("FIN-005 accountant exports", () => {
  it("the query: a date range of at most 366 days, from not after to", () => {
    expect(
      financeExportQuerySchema.safeParse({ from: "2026-04-01", to: "2027-03-31" }).success,
    ).toBe(true);
    expect(
      financeExportQuerySchema.safeParse({ from: "2026-04-01", to: "2027-04-02" }).success,
    ).toBe(false);
    expect(
      financeExportQuerySchema.safeParse({ from: "2027-01-02", to: "2027-01-01" }).success,
    ).toBe(false);
    expect(financeExportQuerySchema.safeParse({ from: "2027-01-01" }).success).toBe(false);
  });

  it("five registers, each with its route, finance.export and its sensitive key", () => {
    expect(FINANCE_REGISTERS).toEqual([
      "sales-register",
      "receipts-register",
      "purchase-register",
      "supplier-payments-register",
      "tcs-register",
    ]);
    expect(FINANCE_EXPORT_ROUTES.map((r) => [r.path, r.permission])).toEqual(
      FINANCE_REGISTERS.map((r) => [`/finance/exports/${r}`, "finance.export"]),
    );
    expect(FINANCE_EXPORT_SENSITIVE_KEY).toEqual({
      "sales-register": "sensitive.customer_payments",
      "receipts-register": "sensitive.customer_payments",
      "purchase-register": "sensitive.supplier_payments",
      "supplier-payments-register": "sensitive.supplier_payments",
      "tcs-register": "sensitive.customer_payments",
    });
  });

  it("tcs-register (FIN-007, D-096): one row per receipt with TCS, reversals negative, estimate marked", () => {
    expect(FINANCE_EXPORT_COLUMNS["tcs-register"]).toEqual([
      "recordType",
      "receiptNumber",
      "date",
      "booking",
      "customer",
      "base",
      "ratePercent",
      "tcs",
      "ruleCode",
      "estimate",
    ]);
  });

  it("columns are fixed; no bank details, no free-text notes", () => {
    for (const r of FINANCE_REGISTERS) {
      const cols = FINANCE_EXPORT_COLUMNS[r];
      expect(new Set(cols).size, r).toBe(cols.length);
      for (const c of cols) expect(c, `${r}.${c}`).not.toMatch(/bank|account|ifsc|note|remark/i);
    }
    expect(FINANCE_EXPORT_COLUMNS["sales-register"]).toEqual(
      expect.arrayContaining([
        "documentType",
        "number",
        "draft",
        "taxable",
        "cgst",
        "sgst",
        "igst",
        "total",
      ]),
    );
    expect(FINANCE_EXPORT_COLUMNS["purchase-register"]).toEqual(
      expect.arrayContaining(["supplier", "billNo", "currency", "amount", "gst", "itcEligible"]),
    );
  });

  it("file name and audit action", () => {
    expect(financeExportFileName("sales-register", "2026-04-01", "2027-03-31")).toBe(
      "sales-register-2026-04-01-to-2027-03-31.csv",
    );
    expect(AUDIT_ACTIONS.FINANCE_EXPORTED).toEqual({ category: "finance", module: "finance" });
  });
});
