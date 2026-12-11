/**
 * CRM-6 CSV exports (D-083): row mapping, the size guard, the audit summary of the filters and the
 * HTTP response. The column order comes from the contract (CUSTOMER_EXPORT_COLUMNS,
 * ENQUIRY_EXPORT_COLUMNS); the body is written by csv.ts (BOM, CRLF, formula guard). No I/O here.
 *
 * Enquiry exports carry no free text (requirements, remarks); customer exports carry the phone numbers
 * and email the customer view shows (owner-approved).
 */
import { StreamableFile } from "@nestjs/common";
import type { Response } from "express";
import {
  CUSTOMER_EXPORT_COLUMNS,
  ENQUIRY_EXPORT_COLUMNS,
  EXPORT_MAX_ROWS,
  exportFileName,
  paiseToRupeesText,
  toCsv,
  type CsvValue,
  type ExportKind,
} from "@ghar/contracts";
import { BusinessRuleException } from "../access/exceptions";
import type { CustomerRow } from "../customers/customer-access.service";
import type { EnquiryRow } from "../enquiries/enquiry-access.service";
import { isoDate } from "../enquiries/enquiry-views";
import type { Prisma } from "../generated/prisma/client";

/** Throws 422 `export_too_large` when more rows match than EXPORT_MAX_ROWS. Nothing is written. */
export function withinExportLimit<T>(rows: readonly T[]): readonly T[] {
  if (rows.length > EXPORT_MAX_ROWS) {
    throw new BusinessRuleException([
      {
        path: "",
        code: "export_too_large",
        message: `More than ${EXPORT_MAX_ROWS} rows match; narrow the filters and export again`,
      },
    ]);
  }
  return rows;
}

/** One customer as a CSV row, in CUSTOMER_EXPORT_COLUMNS order. */
export function customerExportRow(c: CustomerRow): CsvValue[] {
  const primary = c.phones.find((x) => x.isPrimary === true);
  return [
    c.id,
    c.displayName,
    c.type,
    primary?.phoneE164 ?? null,
    c.phones.filter((x) => x.isPrimary !== true).map((x) => x.phoneE164),
    c.email,
    c.city,
    c.stateCode,
    c.country,
    c.gstin,
    c.lifecycle,
    c.source,
    c.tags,
    c.owner.name,
    c.archivedAt !== null,
    c.createdAt.toISOString(),
    c.updatedAt.toISOString(),
  ];
}

/** One enquiry as a CSV row, in ENQUIRY_EXPORT_COLUMNS order (no requirements or remarks). */
export function enquiryExportRow(e: EnquiryRow): CsvValue[] {
  const primary = e.customer.phones[0];
  return [
    e.id,
    e.customer.displayName,
    primary?.phoneE164 ?? null,
    e.status,
    e.priority,
    e.tripType,
    e.destinations,
    e.startingCity,
    isoDate(e.travelStart),
    isoDate(e.travelEnd),
    e.nights,
    e.adults,
    e.childAges.map((age) => String(age)),
    e.infants,
    e.budgetPaise === null ? null : paiseToRupeesText(e.budgetPaise),
    e.source,
    e.lostReason,
    e.owner.name,
    e.archivedAt !== null,
    e.createdAt.toISOString(),
    e.updatedAt.toISOString(),
  ];
}

export function customerExportCsv(rows: readonly CustomerRow[]): string {
  return toCsv(CUSTOMER_EXPORT_COLUMNS, rows.map(customerExportRow));
}

export function enquiryExportCsv(rows: readonly EnquiryRow[]): string {
  return toCsv(ENQUIRY_EXPORT_COLUMNS, rows.map(enquiryExportRow));
}

/**
 * The filters as the audit row keeps them: scalar values only. The free-text search is never written
 * (it is typed by users and can be a name or a phone number); only the fact that one was used is.
 */
export function exportAuditFilters(q: object): Prisma.InputJsonObject {
  const out: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(q)) {
    if (value === undefined) continue;
    if (key === "q") out.hasSearch = true;
    else if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      out[key] = value;
    }
  }
  return out;
}

/** The attachment response: CSV bytes (UTF-8 with its BOM), no caching, never sniffed. */
export function csvDownload(
  res: Response,
  kind: ExportKind,
  istDate: string,
  csv: string,
): StreamableFile {
  res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  const body = Buffer.from(csv, "utf8");
  return new StreamableFile(body, {
    type: "text/csv; charset=utf-8",
    disposition: `attachment; filename="${exportFileName(kind, istDate)}"`,
    length: body.length,
  });
}
