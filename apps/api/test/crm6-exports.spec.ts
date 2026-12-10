/**
 * CRM-6 export helpers (D-083), pure: the column mapping of a customer and an enquiry row, the audit
 * summary of the filters (free text never written), the 422 size guard and the download response.
 */
import { CUSTOMER_EXPORT_COLUMNS, ENQUIRY_EXPORT_COLUMNS, EXPORT_MAX_ROWS } from "@ghar/contracts";
import { StreamableFile } from "@nestjs/common";
import type { Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { BusinessRuleException } from "../src/access/exceptions";
import type { CustomerRow } from "../src/customers/customer-access.service";
import type { EnquiryRow } from "../src/enquiries/enquiry-access.service";
import {
  csvDownload,
  customerExportCsv,
  enquiryExportCsv,
  exportAuditFilters,
  withinExportLimit,
} from "../src/crm-management/crm-exports";

const CREATED = new Date("2026-12-01T06:30:00.000Z");
const UPDATED = new Date("2026-12-02T06:30:00.000Z");

function customer(over: Partial<CustomerRow> = {}): CustomerRow {
  return {
    id: "0193a9f2-6c1e-7b3a-9f00-0000000000c1",
    organizationId: "org",
    type: "INDIVIDUAL",
    displayName: 'Asha, "Ash" Rao',
    email: "asha@example.test",
    city: "Pune",
    stateCode: "27",
    country: "IN",
    gstin: null,
    source: "WEBSITE",
    tags: ["VIP", "Repeat"],
    lifecycle: "PROSPECT",
    ownerId: "owner",
    createdById: "owner",
    departmentId: null,
    archivedAt: null,
    version: 1,
    createdAt: CREATED,
    updatedAt: UPDATED,
    phones: [
      { phoneE164: "+919876543210", isPrimary: true, position: 0 },
      { phoneE164: "+919812345678", isPrimary: false, position: 1 },
    ],
    owner: { id: "owner", name: "Owner Name" },
    createdBy: { id: "owner", name: "Owner Name" },
    ...over,
  } as unknown as CustomerRow;
}

function enquiry(over: Partial<EnquiryRow> = {}): EnquiryRow {
  return {
    id: "0193a9f2-6c1e-7b3a-9f00-0000000000e1",
    organizationId: "org",
    customerId: "c1",
    status: "QUALIFIED",
    priority: "HIGH",
    lostReason: null,
    destinations: ["Goa", "Kerala"],
    tripType: "DOMESTIC",
    startingCity: "Mumbai",
    travelStart: new Date("2027-01-10T00:00:00.000Z"),
    travelEnd: new Date("2027-01-14T00:00:00.000Z"),
    flexibleDates: false,
    nights: 4,
    adults: 2,
    childAges: [7, 12],
    infants: 1,
    requirements: "SECRET REQUIREMENTS",
    budgetPaise: 1234550n,
    source: "REFERRAL",
    remarks: "SECRET REMARKS",
    ownerId: "owner",
    createdById: "owner",
    departmentId: null,
    archivedAt: null,
    version: 1,
    lastItineraryOptionNo: 0,
    createdAt: CREATED,
    updatedAt: UPDATED,
    customer: {
      id: "c1",
      displayName: "Asha Rao",
      archivedAt: null,
      phones: [{ phoneE164: "+919876543210" }],
    },
    owner: { id: "owner", name: "Owner Name" },
    createdBy: { id: "owner", name: "Owner Name" },
    ...over,
  } as unknown as EnquiryRow;
}

describe("customer export rows", () => {
  it("writes the contract's columns in order, with the guard, quoting, lists and ISO instants", () => {
    const text = customerExportCsv([customer()]);
    expect(text.startsWith("﻿")).toBe(true);
    expect(text.endsWith("\r\n")).toBe(true);
    const [header, row] = text.slice(1).split("\r\n");
    expect(header).toBe(CUSTOMER_EXPORT_COLUMNS.join(","));
    expect(row).toBe(
      [
        "0193a9f2-6c1e-7b3a-9f00-0000000000c1",
        '"Asha, ""Ash"" Rao"',
        "INDIVIDUAL",
        "'+919876543210",
        "'+919812345678",
        "asha@example.test",
        "Pune",
        "27",
        "IN",
        "",
        "PROSPECT",
        "WEBSITE",
        "VIP; Repeat",
        "Owner Name",
        "false",
        "2026-12-01T06:30:00.000Z",
        "2026-12-02T06:30:00.000Z",
      ].join(","),
    );
  });

  it("writes an archived customer as true and an empty phone list as an empty cell", () => {
    const row = customerExportCsv([
      customer({ displayName: "Plain Name", archivedAt: UPDATED, phones: [] as never }),
    ]).split("\r\n")[1];
    const cells = row?.split(",") ?? [];
    expect(cells[CUSTOMER_EXPORT_COLUMNS.indexOf("archived")]).toBe("true");
    expect(cells[CUSTOMER_EXPORT_COLUMNS.indexOf("phone")]).toBe("");
  });
});

describe("enquiry export rows", () => {
  it("carries the customer and the budget in rupees, and no requirements or remarks", () => {
    const text = enquiryExportCsv([enquiry()]);
    const [header, row] = text.slice(1).split("\r\n");
    expect(header).toBe(ENQUIRY_EXPORT_COLUMNS.join(","));
    expect(row).toContain("Asha Rao");
    expect(row).toContain("'+919876543210");
    expect(row).toContain(",12345.50,");
    expect(row).toContain(",Goa; Kerala,");
    expect(row).toContain(",2027-01-10,2027-01-14,");
    expect(row).toContain(",7; 12,");
    expect(text).not.toContain("SECRET REQUIREMENTS");
    expect(text).not.toContain("SECRET REMARKS");
  });

  it("leaves the budget and the travel dates empty when they are not set", () => {
    const row = enquiryExportCsv([
      enquiry({ budgetPaise: null, travelStart: null, childAges: [] as never }),
    ]).split("\r\n")[1];
    const cells = row?.split(",") ?? [];
    expect(cells[ENQUIRY_EXPORT_COLUMNS.indexOf("budgetInr")]).toBe("");
    expect(cells[ENQUIRY_EXPORT_COLUMNS.indexOf("travelStart")]).toBe("");
  });

  it("writes whole and fractional paise without floating point", () => {
    const one =
      enquiryExportCsv([enquiry({ budgetPaise: 5n })])
        .split("\r\n")[1]
        ?.split(",") ?? [];
    expect(one[ENQUIRY_EXPORT_COLUMNS.indexOf("budgetInr")]).toBe("0.05");
  });
});

describe("exportAuditFilters", () => {
  it("keeps the scalar filters and drops the unset ones", () => {
    expect(
      exportAuditFilters({
        type: "INDIVIDUAL",
        includeArchived: false,
        ownerEmployeeId: undefined,
      }),
    ).toEqual({ type: "INDIVIDUAL", includeArchived: false });
  });

  it("never writes the free-text search, only that one was used", () => {
    expect(exportAuditFilters({ q: "Asha 98765", includeArchived: true })).toEqual({
      hasSearch: true,
      includeArchived: true,
    });
  });

  it("keeps no list values", () => {
    expect(exportAuditFilters({ tags: ["VIP"], stage: "lead" })).toEqual({ stage: "lead" });
  });
});

describe("withinExportLimit", () => {
  it("passes up to EXPORT_MAX_ROWS rows", () => {
    const rows = Array.from({ length: EXPORT_MAX_ROWS }, (_, i) => i);
    expect(withinExportLimit(rows)).toBe(rows);
  });

  it("refuses one row more with 422 export_too_large", () => {
    const rows = Array.from({ length: EXPORT_MAX_ROWS + 1 }, (_, i) => i);
    try {
      withinExportLimit(rows);
      expect.unreachable("the export above the limit must be refused");
    } catch (e) {
      expect(e).toBeInstanceOf(BusinessRuleException);
      expect((e as BusinessRuleException).fieldErrors[0]).toMatchObject({
        code: "export_too_large",
      });
    }
  });
});

describe("csvDownload", () => {
  it("answers the attachment with no-store, no sniffing and the UTF-8 BOM bytes", () => {
    const set = vi.fn();
    const res = { set } as unknown as Response;
    const file = csvDownload(res, "enquiries", "2026-12-10", "﻿a,b\r\n");
    expect(set).toHaveBeenCalledWith({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    expect(file).toBeInstanceOf(StreamableFile);
    const opts = file.getHeaders();
    expect(opts.type).toBe("text/csv; charset=utf-8");
    expect(opts.disposition).toBe('attachment; filename="enquiries-2026-12-10.csv"');
    expect(opts.length).toBe(Buffer.byteLength("﻿a,b\r\n", "utf8"));
  });
});
