/**
 * FIN-005: accountant exports (D-093). Orchestrator-owned.
 *
 *   GET /finance/exports/sales-register?from&to              [finance.export + sensitive.customer_payments]
 *   GET /finance/exports/receipts-register?from&to           [finance.export + sensitive.customer_payments]
 *   GET /finance/exports/purchase-register?from&to           [finance.export + sensitive.supplier_payments]
 *   GET /finance/exports/supplier-payments-register?from&to  [finance.export + sensitive.supplier_payments]
 *   GET /finance/exports/tcs-register?from&to                [finance.export + sensitive.customer_payments]
 *
 * FINANCIAL_AND_GST_RULES §7: registers for the CA's accounting software; we export, we do not keep the
 * books (D-011). Every route answers text/csv built with csv.ts (UTF-8 BOM, CRLF, formula guard),
 * `Content-Disposition: attachment; filename="<financeExportFileName>"`, `Cache-Control: no-store`.
 * The sensitive key is checked after the finance.export key (403 naming the missing key). AC-22: without
 * finance.export → 403. `from`/`to` are calendar dates (inclusive), at most 366 days apart (400).
 *
 * Rows (ordered by date, then document or record number, then id), dates YYYY-MM-DD, money as decimals:
 *   sales-register     every invoice (invoiceDate in range) and every credit note (noteDate in range),
 *                      drafts included and marked `draft` true; credit notes carry negative amounts and the
 *                      original invoice number. CGST/SGST/IGST are summed per document from its lines.
 *   receipts-register  customer payments that became RECEIVED in range (receipt date), plus refunds and
 *                      reversals dated in range as negative rows (recordType RECEIPT / REFUND / REVERSAL).
 *   purchase-register  supplier bills with billDate in range, cancelled ones included (status CANCELLED,
 *                      amounts as billed); amounts in the bill's currency with its exponent; `gst` empty for
 *                      foreign bills; settled and outstanding as of the export.
 *   supplier-payments-register  supplier payments with paidOn in range, and their reversals dated in range
 *                      as negative rows (amount, TDS and INR paid negated).
 * Scope: rows are bounded by both the caller's finance.view and finance.export scopes, through the record
 * that carries the scope: the booking for sales and receipts (D-079), the bill for purchases and supplier
 * payments (D-091). More than EXPORT_MAX_ROWS rows → 422 `export_too_large` (narrow the dates). No bank
 * details, no free-text notes or reasons, no supplier cost or margin. Audit FINANCE_EXPORTED with the
 * register, the range and the row count, never row data.
 *
 *   tcs-register       (FIN-007, D-096) every RECEIVED payment of a TCS booking received in range (recordType
 *                      TCS, or TCS_RULE_MISSING with empty rate and tcs), and every REVERSAL dated in range of
 *                      such a payment as a negative row (recordType REVERSAL); `estimate` true while the rule is
 *                      PENDING_CA. Booking scope as for receipts.
 * GSTR-1 sections (B2B / B2CL / B2CS / HSN) wait for the CA's answers and for production invoicing; a
 * GSTR-1 file built from draft invoices would mislead. The TCS register is provisional (D-096).
 */
import { z } from "zod";
import { calendarDateSchema } from "./common.js";
import type { CrmRoute } from "./crm.js";
import type { SensitivePermission } from "./permissions.js";

export const FINANCE_REGISTERS = [
  "sales-register",
  "receipts-register",
  "purchase-register",
  "supplier-payments-register",
  "tcs-register",
] as const;
export type FinanceRegister = (typeof FINANCE_REGISTERS)[number];

export const FINANCE_EXPORT_SENSITIVE_KEY: Readonly<Record<FinanceRegister, SensitivePermission>> =
  Object.freeze({
    "sales-register": "sensitive.customer_payments",
    "receipts-register": "sensitive.customer_payments",
    "purchase-register": "sensitive.supplier_payments",
    "supplier-payments-register": "sensitive.supplier_payments",
    "tcs-register": "sensitive.customer_payments",
  });

const MAX_RANGE_DAYS = 366;
const dayNumber = (d: string) =>
  Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86_400_000;

export const financeExportQuerySchema = z
  .strictObject({ from: calendarDateSchema, to: calendarDateSchema })
  .superRefine((q, ctx) => {
    if (q.to < q.from) ctx.addIssue({ code: "custom", path: ["to"], message: "Before from" });
    else if (dayNumber(q.to) - dayNumber(q.from) + 1 > MAX_RANGE_DAYS)
      ctx.addIssue({ code: "custom", path: ["to"], message: "At most 366 days" });
  });
export type FinanceExportQuery = z.infer<typeof financeExportQuerySchema>;

/** Header rows, in order. Amounts are decimals in rupees (or the bill's currency where stated). */
export const FINANCE_EXPORT_COLUMNS = Object.freeze({
  "sales-register": [
    "documentType",
    "number",
    "date",
    "draft",
    "originalInvoice",
    "booking",
    "customer",
    "customerGstin",
    "customerState",
    "placeOfSupply",
    "taxable",
    "cgst",
    "sgst",
    "igst",
    "total",
  ],
  "receipts-register": [
    "recordType",
    "receiptNumber",
    "date",
    "booking",
    "customer",
    "method",
    "reference",
    "amount",
  ],
  "purchase-register": [
    "supplier",
    "supplierCategory",
    "billNo",
    "billDate",
    "dueDate",
    "currency",
    "amount",
    "gst",
    "itcEligible",
    "status",
    "settled",
    "outstanding",
    "booking",
  ],
  "supplier-payments-register": [
    "recordType",
    "date",
    "supplier",
    "billNo",
    "method",
    "reference",
    "currency",
    "amount",
    "tds",
    "inrPaid",
  ],
  "tcs-register": [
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
  ],
} as const satisfies Record<FinanceRegister, readonly string[]>);

/** `<register>-<from>-to-<to>.csv` */
export function financeExportFileName(register: FinanceRegister, from: string, to: string): string {
  calendarDateSchema.parse(from);
  calendarDateSchema.parse(to);
  return `${register}-${from}-to-${to}.csv`;
}

export const FINANCE_EXPORT_ROUTES: readonly CrmRoute[] = Object.freeze(
  FINANCE_REGISTERS.map((r) => ({
    method: "GET" as const,
    path: `/finance/exports/${r}`,
    permission: "finance.export" as const,
  })),
);
