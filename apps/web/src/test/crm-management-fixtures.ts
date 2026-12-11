import {
  CUSTOMER_EXPORT_COLUMNS,
  ENQUIRY_EXPORT_COLUMNS,
  type AssignmentHistory,
  type AssignmentHistoryItem,
  type CrmHandoverPreview,
  type CrmHandoverResult,
  type DashboardCrm,
} from "@ghar/contracts";
import { IDS } from "./fixtures";
import { RIYA_ID, uid } from "./admin-fixtures";
import { CUSTOMER_ONE } from "./customer-fixtures";
import { ENQUIRY_ONE } from "./enquiry-fixtures";

/** CRM-6 fixtures: contract-valid assignment history, handover previews and results, CSV bodies. */

export const SOURCE_EMPLOYEE_ID = uid(60);
export const TARGET_EMPLOYEE_ID = uid(61);
export const HISTORY_ENQUIRY_ID = ENQUIRY_ONE;
export const HISTORY_CUSTOMER_ID = CUSTOMER_ONE;

export function historyItem(overrides: Partial<AssignmentHistoryItem> = {}): AssignmentHistoryItem {
  return {
    kind: "OWNER",
    role: null,
    employee: { employeeId: IDS.employee, name: "Asha Verma" },
    from: "2026-12-01T09:00:00.000Z",
    to: null,
    changedBy: null,
    reason: null,
    ...overrides,
  };
}

export function assignmentHistory(items: AssignmentHistoryItem[]): AssignmentHistory {
  return { items };
}

/** A customer handed from one owner to another: the current owner period, then the earlier one. */
export function ownerChangeHistory(): AssignmentHistory {
  return assignmentHistory([
    historyItem({
      employee: { employeeId: RIYA_ID, name: "Riya Sharma" },
      from: "2026-12-06T10:00:00.000Z",
      changedBy: { employeeId: IDS.employee, name: "Asha Verma" },
      reason: "Handed over before the Goa trip.",
    }),
    historyItem({
      employee: { employeeId: IDS.employee, name: "Asha Verma" },
      from: "2026-12-01T09:00:00.000Z",
      to: "2026-12-06T10:00:00.000Z",
    }),
  ]);
}

export function handoverPreview(overrides: Partial<CrmHandoverPreview> = {}): CrmHandoverPreview {
  return {
    employeeId: SOURCE_EMPLOYEE_ID,
    customers: { count: 3 },
    enquiries: { count: 2 },
    tasks: { count: 5 },
    ...overrides,
  };
}

export function handoverResult(overrides: Partial<CrmHandoverResult> = {}): CrmHandoverResult {
  return { customers: { moved: 3 }, enquiries: { moved: 2 }, tasks: { moved: 5 }, ...overrides };
}

/** Dashboard crm section with both parts. Tests remove the parts they want absent. */
export function dashboardCrm(overrides: Partial<DashboardCrm> = {}): DashboardCrm {
  return {
    enquiries: {
      scope: "all",
      leads: 7,
      active: 4,
      createdThisMonth: 9,
      monthStart: "2026-12-01",
    },
    followUps: { dueToday: 3, overdue: 1 },
    ...overrides,
  };
}

/** CSV body in the contract's column order, with one data row. */
export function customerCsv(): string {
  const row = [
    CUSTOMER_ONE,
    "Meera Kapoor",
    "INDIVIDUAL",
    "+919876543210",
    "",
    "",
    "Pune",
    "",
    "IN",
    "",
    "PROSPECT",
    "WALK_IN",
    "",
    "Asha Verma",
    "false",
    "2026-12-05T09:00:00.000Z",
    "2026-12-06T09:00:00.000Z",
  ];
  return `${CUSTOMER_EXPORT_COLUMNS.join(",")}\r\n${row.join(",")}\r\n`;
}

export function enquiryCsv(): string {
  return `${ENQUIRY_EXPORT_COLUMNS.join(",")}\r\n`;
}

/** Headers the server sends with a CSV export (csv.ts / CRM-6 contract). */
export function csvResponseInit(filename: string): ResponseInit {
  return {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  };
}
