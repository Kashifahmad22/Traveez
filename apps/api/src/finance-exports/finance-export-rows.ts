/**
 * FIN-005-BE accountant exports (D-093): the row mapping of the four registers. Pure: no I/O, no Prisma types.
 * The service loads the stored rows, these functions turn them into CSV cells with the contract's columns,
 * and `toCsv` (csv.ts) writes the file. Money is integer minor units (bigint) formatted by the contract's
 * helpers; a credit note, a refund, a reversal or a supplier payment reversal is a negative row.
 */
import {
  type CsvValue,
  type CurrencyCode,
  FINANCE_EXPORT_COLUMNS,
  type FinanceRegister,
  currencyExponent,
  minorToDecimalText,
  paiseToRupeesText,
  toCsv,
} from "@ghar/contracts";

/** The stored tax lines of a document line: [{component, rateBps, amountPaise}] (amounts as strings). */
export interface StoredTaxJson {
  component: string;
  amountPaise: string;
}

/** A row with its sort key: date, then number, then id (the contract's order). */
export interface KeyedRow {
  date: string;
  number: string;
  id: string;
  cells: CsvValue[];
}

/** Sums the CGST, SGST and IGST amounts of a document from its lines (paise, positive as stored). */
export function gstTotalsOf(lines: readonly { tax: unknown }[]): {
  cgst: bigint;
  sgst: bigint;
  igst: bigint;
} {
  const out = { cgst: 0n, sgst: 0n, igst: 0n };
  for (const line of lines) {
    for (const t of line.tax as StoredTaxJson[]) {
      const amount = BigInt(t.amountPaise);
      if (t.component === "CGST") out.cgst += amount;
      else if (t.component === "SGST") out.sgst += amount;
      else if (t.component === "IGST") out.igst += amount;
    }
  }
  return out;
}

/** Customer block of an invoice's frozen buyer snapshot (the name, GSTIN and state at issue time). */
export interface BuyerBlock {
  name: string;
  gstin: string | null;
  stateCode: string | null;
}

export interface SalesDocument {
  kind: "INVOICE" | "CREDIT_NOTE";
  id: string;
  number: string;
  date: string;
  /** A credit note takes its invoice's flag (a draft invoice is credited by a draft note). */
  draft: boolean;
  originalInvoice: string | null;
  bookingNumber: string;
  buyer: BuyerBlock;
  placeOfSupply: string;
  taxablePaise: bigint;
  totalPaise: bigint;
  lines: readonly { tax: unknown }[];
}

/** A sales row: a credit note is negated in every amount column. */
export function salesRow(d: SalesDocument): KeyedRow {
  const sign: bigint = d.kind === "CREDIT_NOTE" ? -1n : 1n;
  const gst = gstTotalsOf(d.lines);
  return {
    date: d.date,
    number: d.number,
    id: d.id,
    cells: [
      d.kind,
      d.number,
      d.date,
      d.draft,
      d.originalInvoice,
      d.bookingNumber,
      d.buyer.name,
      d.buyer.gstin,
      d.buyer.stateCode,
      d.placeOfSupply,
      paiseToRupeesText(d.taxablePaise * sign),
      paiseToRupeesText(gst.cgst * sign),
      paiseToRupeesText(gst.sgst * sign),
      paiseToRupeesText(gst.igst * sign),
      paiseToRupeesText(d.totalPaise * sign),
    ],
  };
}

export type ReceiptRecordType = "RECEIPT" | "REFUND" | "REVERSAL";

export interface ReceiptEntry {
  recordType: ReceiptRecordType;
  /** The row's own id (the payment for a receipt, the return for a refund or reversal). */
  id: string;
  /** The receipt the row belongs to (a refund or reversal carries its payment's receipt number). */
  receiptNumber: string;
  date: string;
  bookingNumber: string;
  customerName: string;
  method: string;
  reference: string | null;
  amountPaise: bigint;
}

/** A receipts row: refunds and reversals are negative. */
export function receiptRow(r: ReceiptEntry): KeyedRow {
  const sign: bigint = r.recordType === "RECEIPT" ? 1n : -1n;
  return {
    date: r.date,
    number: r.receiptNumber,
    id: r.id,
    cells: [
      r.recordType,
      r.receiptNumber,
      r.date,
      r.bookingNumber,
      r.customerName,
      r.method,
      r.reference,
      paiseToRupeesText(r.amountPaise * sign),
    ],
  };
}

export type TcsRecordType = "TCS" | "TCS_RULE_MISSING" | "REVERSAL";

/** One TCS register entry: a RECEIVED payment of a TCS booking, or the reversal of one (amounts unsigned here). */
export interface TcsEntry {
  recordType: TcsRecordType;
  id: string;
  receiptNumber: string;
  date: string;
  bookingNumber: string;
  customerName: string;
  basePaise: bigint;
  rateBps: number | null;
  tcsPaise: bigint | null;
  ruleCode: string | null;
  estimate: boolean | null;
}

/** "2.00" from basis points (integer arithmetic only); the register's rate is a plain decimal. */
export function rateDecimalText(bps: number): string {
  return `${Math.trunc(bps / 100)}.${String(bps % 100).padStart(2, "0")}`;
}

/** A TCS row: a reversal is negative (base and TCS); a rule-missing receipt has no rate, TCS or estimate. */
export function tcsRow(t: TcsEntry): KeyedRow {
  const sign: bigint = t.recordType === "REVERSAL" ? -1n : 1n;
  return {
    date: t.date,
    number: t.receiptNumber,
    id: t.id,
    cells: [
      t.recordType,
      t.receiptNumber,
      t.date,
      t.bookingNumber,
      t.customerName,
      paiseToRupeesText(t.basePaise * sign),
      t.rateBps === null ? "" : rateDecimalText(t.rateBps),
      t.tcsPaise === null ? "" : paiseToRupeesText(t.tcsPaise * sign),
      t.ruleCode ?? "",
      t.estimate === null ? "" : String(t.estimate),
    ],
  };
}

export interface PurchaseBillEntry {
  id: string;
  supplierName: string;
  supplierCategory: string;
  billNo: string;
  billDate: string;
  dueDate: string | null;
  currency: string;
  amountMinor: bigint;
  /** GST included in the bill (INR bills only; null for a foreign bill). */
  gstMinor: bigint | null;
  itcEligible: boolean;
  status: string;
  settledMinor: bigint;
  outstandingMinor: bigint;
  bookingNumber: string | null;
}

/** A purchase row: the bill as billed, in its own currency and exponent. */
export function purchaseRow(b: PurchaseBillEntry): KeyedRow {
  const exp = currencyExponent(b.currency as CurrencyCode);
  return {
    date: b.billDate,
    number: b.billNo,
    id: b.id,
    cells: [
      b.supplierName,
      b.supplierCategory,
      b.billNo,
      b.billDate,
      b.dueDate,
      b.currency,
      minorToDecimalText(b.amountMinor, exp),
      b.gstMinor === null ? null : minorToDecimalText(b.gstMinor, exp),
      b.itcEligible,
      b.status,
      minorToDecimalText(b.settledMinor, exp),
      minorToDecimalText(b.outstandingMinor, exp),
      b.bookingNumber,
    ],
  };
}

export type SupplierPaymentRecordType = "PAYMENT" | "REVERSAL";

export interface SupplierPaymentEntry {
  recordType: SupplierPaymentRecordType;
  id: string;
  date: string;
  supplierName: string;
  billNo: string;
  method: string;
  reference: string;
  currency: string;
  amountMinor: bigint;
  tdsMinor: bigint;
  /** INR actually paid for a foreign bill (null for an INR bill). */
  inrPaise: bigint | null;
}

/** A supplier payment row; a reversal is negative in amount, TDS and INR paid. */
export function supplierPaymentRow(p: SupplierPaymentEntry): KeyedRow {
  const sign: bigint = p.recordType === "PAYMENT" ? 1n : -1n;
  const exp = currencyExponent(p.currency as CurrencyCode);
  return {
    date: p.date,
    number: p.billNo,
    id: p.id,
    cells: [
      p.recordType,
      p.date,
      p.supplierName,
      p.billNo,
      p.method,
      p.reference,
      p.currency,
      minorToDecimalText(p.amountMinor * sign, exp),
      minorToDecimalText(p.tdsMinor * sign, exp),
      p.inrPaise === null ? null : paiseToRupeesText(p.inrPaise * sign),
    ],
  };
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** The rows in the contract's order (date, number, id), as cells. */
export function orderedCells(rows: readonly KeyedRow[]): CsvValue[][] {
  return [...rows]
    .sort(
      (a, b) =>
        compareText(a.date, b.date) || compareText(a.number, b.number) || compareText(a.id, b.id),
    )
    .map((r) => r.cells);
}

/** The whole CSV of one register (BOM, header from the contract, CRLF rows). */
export function registerCsv(register: FinanceRegister, rows: readonly KeyedRow[]): string {
  return toCsv(FINANCE_EXPORT_COLUMNS[register], orderedCells(rows));
}
