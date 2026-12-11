import { describe, expect, it } from "vitest";
import {
  CRM_MANAGEMENT_ROUTES,
  CUSTOMER_EXPORT_COLUMNS,
  ENQUIRY_EXPORT_COLUMNS,
  EXPORT_MAX_ROWS,
  HANDOVER_TYPES,
  HANDOVER_TYPE_PERMISSIONS,
  assignmentHistorySchema,
  crmHandoverPreviewSchema,
  crmHandoverRequestSchema,
  crmHandoverResultSchema,
  customerExportQuerySchema,
  enquiryExportQuerySchema,
  exportFileName,
} from "./crm-management.js";
import { AUDIT_ACTIONS } from "./admin.js";
import { isPermissionKey } from "./permissions.js";

const ID = "0b8e6f2a-1c3d-4e5f-8a9b-0c1d2e3f4a5b";
const ID2 = "1c9f7a3b-2d4e-4f60-9bac-1d2e3f4a5b6c";
const asha = { employeeId: ID, name: "Asha" };

const ownerPeriod = {
  kind: "OWNER",
  role: null,
  employee: asha,
  from: "2026-12-01T05:00:00.000Z",
  to: null,
  changedBy: null,
  reason: null,
};

describe("assignment history", () => {
  it("accepts owner periods and shared-access periods, newest first", () => {
    const parsed = assignmentHistorySchema.parse({
      items: [
        { ...ownerPeriod, from: "2026-12-05T05:00:00.000Z", changedBy: asha, reason: "Leaver" },
        {
          kind: "ASSIGNMENT",
          role: "SECONDARY",
          employee: { employeeId: ID2, name: "Ravi" },
          from: "2026-12-02T05:00:00.000Z",
          to: "2026-12-04T05:00:00.000Z",
          changedBy: asha,
          reason: null,
        },
        { ...ownerPeriod, to: "2026-12-05T05:00:00.000Z" },
      ],
    });
    expect(parsed.items).toHaveLength(3);
  });

  it("requires a role for an assignment and none for an owner period", () => {
    expect(() =>
      assignmentHistorySchema.parse({ items: [{ ...ownerPeriod, role: "PRIMARY" }] }),
    ).toThrow();
    expect(() =>
      assignmentHistorySchema.parse({ items: [{ ...ownerPeriod, kind: "ASSIGNMENT" }] }),
    ).toThrow();
  });

  it("rejects a period that ends before it starts", () => {
    expect(() =>
      assignmentHistorySchema.parse({
        items: [{ ...ownerPeriod, to: "2026-11-30T05:00:00.000Z" }],
      }),
    ).toThrow();
  });

  it("carries no contact, money or permission data", () => {
    expect(() =>
      assignmentHistorySchema.parse({ items: [{ ...ownerPeriod, email: "a@b.in" }] }),
    ).toThrow();
  });
});

describe("CRM handover (reassignment wizard)", () => {
  it("moves each record type to one person (owner-approved); at least one type", () => {
    expect(
      crmHandoverRequestSchema.parse({
        customers: { toEmployeeId: ID2 },
        tasks: { toEmployeeId: ID2 },
        reason: "Asha left the company",
      }),
    ).toMatchObject({ customers: { toEmployeeId: ID2 } });
    expect(() => crmHandoverRequestSchema.parse({ reason: "Asha left the company" })).toThrow();
  });

  it("needs a reason of at least 5 characters", () => {
    expect(() =>
      crmHandoverRequestSchema.parse({ enquiries: { toEmployeeId: ID2 }, reason: "x" }),
    ).toThrow();
  });

  it("rejects unknown fields (no per-record selection, no expectedVersion)", () => {
    expect(() =>
      crmHandoverRequestSchema.parse({
        customers: { toEmployeeId: ID2, ids: [ID] },
        reason: "Asha left the company",
      }),
    ).toThrow();
  });

  it("each type is governed by <module>.assign at scope all", () => {
    expect(HANDOVER_TYPES).toEqual(["customers", "enquiries", "tasks"]);
    expect(HANDOVER_TYPE_PERMISSIONS).toEqual({
      customers: "customers.assign",
      enquiries: "enquiries.assign",
      tasks: "followups.assign",
    });
  });

  it("preview and result sections are optional (absent when the caller may not move that type)", () => {
    expect(crmHandoverPreviewSchema.parse({ employeeId: ID, customers: { count: 4 } })).toEqual({
      employeeId: ID,
      customers: { count: 4 },
    });
    expect(crmHandoverResultSchema.parse({ tasks: { moved: 0 } })).toEqual({ tasks: { moved: 0 } });
    expect(() => crmHandoverPreviewSchema.parse({ employeeId: ID, customers: null })).toThrow();
  });
});

describe("exports", () => {
  it("takes the list filters but no paging or sort", () => {
    expect(customerExportQuerySchema.parse({ lifecycle: "ACTIVE" })).toEqual({
      lifecycle: "ACTIVE",
      includeArchived: false,
    });
    expect(() => customerExportQuerySchema.parse({ page: "2" })).toThrow();
    expect(() => enquiryExportQuerySchema.parse({ sort: "-updatedAt" })).toThrow();
    expect(enquiryExportQuerySchema.parse({ stage: "lead" })).toMatchObject({ stage: "lead" });
  });

  it("customer export includes contact details (owner-approved)", () => {
    expect(CUSTOMER_EXPORT_COLUMNS).toContain("phone");
    expect(CUSTOMER_EXPORT_COLUMNS).toContain("alternatePhones");
    expect(CUSTOMER_EXPORT_COLUMNS).toContain("email");
  });

  it("enquiry export leaves out free-text requirements and remarks", () => {
    expect(ENQUIRY_EXPORT_COLUMNS).not.toContain("requirements");
    expect(ENQUIRY_EXPORT_COLUMNS).not.toContain("remarks");
    expect(ENQUIRY_EXPORT_COLUMNS).toContain("budgetInr");
  });

  it("no export column names a cost, margin, rate, payment or passport field", () => {
    for (const c of [...CUSTOMER_EXPORT_COLUMNS, ...ENQUIRY_EXPORT_COLUMNS]) {
      expect(c).not.toMatch(/cost|margin|rate|payment|paid|passport|pan/i);
    }
  });

  it("caps the rows of one export", () => {
    expect(EXPORT_MAX_ROWS).toBe(10_000);
  });

  it("names the file by kind and IST date", () => {
    expect(exportFileName("customers", "2026-12-10")).toBe("customers-2026-12-10.csv");
    expect(exportFileName("enquiries", "2026-12-10")).toBe("enquiries-2026-12-10.csv");
  });

  it("audits every export", () => {
    expect(AUDIT_ACTIONS.CUSTOMERS_EXPORTED).toEqual({
      category: "customers",
      module: "customers",
    });
    expect(AUDIT_ACTIONS.ENQUIRIES_EXPORTED).toEqual({
      category: "customers",
      module: "enquiries",
    });
    expect(AUDIT_ACTIONS.CRM_HANDOVER_COMPLETED).toEqual({
      category: "assignments",
      module: null,
    });
  });
});

describe("routes", () => {
  it("lists every CRM-6 route with a valid permission key", () => {
    expect(CRM_MANAGEMENT_ROUTES.map((r) => `${r.method} ${r.path} ${r.permission}`)).toEqual([
      "GET /customers/:id/assignment-history customers.view",
      "GET /enquiries/:id/assignment-history enquiries.view",
      "GET /customers/export customers.export",
      "GET /enquiries/export enquiries.export",
      "GET /employees/:id/crm-handover employees.view",
      "POST /employees/:id/crm-handover employees.edit",
    ]);
    for (const r of CRM_MANAGEMENT_ROUTES) expect(isPermissionKey(r.permission)).toBe(true);
  });
});
