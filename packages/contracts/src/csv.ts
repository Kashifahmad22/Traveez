/**
 * CSV writing for exports (CRM-6, D-083). Orchestrator-owned, pure.
 *
 * - UTF-8 with a byte-order mark (Excel opens it with the right encoding), comma separator, CRLF rows.
 * - RFC 4180 quoting: a cell with a comma, quote, CR or LF is quoted and inner quotes are doubled.
 * - Formula injection guard (OWASP "CSV injection"): a text cell starting with = + - @ TAB or CR gets a
 *   leading apostrophe, so a spreadsheet shows it as text instead of running it. E.164 phones ("+91…")
 *   are therefore written as "'+91…". A plain decimal ("-1000.00") is left as it is: negative register
 *   amounts must stay numbers, and a bare number cannot run anything (FIN-005, D-093).
 * - Arrays are joined with "; ". null / undefined are empty cells.
 * - Money is formatted from integer paise with bigint arithmetic only (paiseToRupeesText).
 */

export const CSV_BOM = "﻿";
const FORMULA_START = /^[=+\-@\t\r]/;
/** A plain decimal such as "-1000.00" is a number to a spreadsheet, not a formula (FIN-005, D-093). */
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;
const NEEDS_QUOTES = /[",\r\n]/;

export type CsvValue = string | number | boolean | null | undefined | readonly string[];

export function csvCell(value: CsvValue): string {
  if (value === null || value === undefined) return "";
  let s: string;
  if (Array.isArray(value)) s = value.join("; ");
  else s = String(value as string | number | boolean);
  if (FORMULA_START.test(s) && !PLAIN_NUMBER.test(s)) s = `'${s}`;
  return NEEDS_QUOTES.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/** The whole file: BOM, header row, data rows; every row ends with CRLF. */
export function toCsv(header: readonly string[], rows: readonly (readonly CsvValue[])[]): string {
  const lines = [header.map(csvCell).join(",")];
  for (const row of rows) {
    if (row.length !== header.length) {
      throw new Error(`CSV row has ${row.length} cells, header has ${header.length}`);
    }
    lines.push(row.map(csvCell).join(","));
  }
  return `${CSV_BOM}${lines.join("\r\n")}\r\n`;
}

/** Integer paise as rupees with two decimals ("1234.56"); no floating point. */
export function paiseToRupeesText(paise: bigint): string {
  const sign = paise < 0n ? "-" : "";
  const abs = paise < 0n ? -paise : paise;
  return `${sign}${(abs / 100n).toString()}.${(abs % 100n).toString().padStart(2, "0")}`;
}

/** Integer minor units as a decimal with the currency's exponent ("1.234" for 3); bigint only (FIN-005). */
export function minorToDecimalText(minor: bigint, exponent: number): string {
  if (!Number.isInteger(exponent) || exponent < 0 || exponent > 4) throw new Error("Bad exponent");
  if (exponent === 0) return minor.toString();
  const sign = minor < 0n ? "-" : "";
  const abs = minor < 0n ? -minor : minor;
  const unit = 10n ** BigInt(exponent);
  return `${sign}${(abs / unit).toString()}.${(abs % unit).toString().padStart(exponent, "0")}`;
}
