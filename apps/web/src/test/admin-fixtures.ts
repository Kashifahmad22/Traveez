import {
  diffAccess,
  type AuditEvent,
  type ResourceAssignment,
  type Department,
  type EmployeeAccessConfig,
  type EmployeeDetail,
  type EmployeeSummary,
  type PermissionGrant,
  type Action,
  type Module,
  type Scope,
  type SensitivePermission,
} from "@ghar/contracts";
import { IDS } from "./fixtures";

/** Valid RFC 9562 v7 UUID for index n (the contract schemas require the version and variant nibbles). */
export function uid(n: number): string {
  return `01970000-0000-7000-8000-${n.toString(16).padStart(12, "0")}`;
}

export const DEPARTMENT_SALES = uid(3);
export const DEPARTMENT_OPS = uid(4);

export const RIYA_ID = uid(10);
export const DEV_ID = uid(11);
export const LAKSHMI_ID = uid(12);
export const TEMPLATE_ID = uid(20);

export function grant(module: Module, action: Action, scope: Scope): PermissionGrant {
  return { module, action, scope };
}

export function departments(): Department[] {
  return [
    { id: DEPARTMENT_SALES, name: "Sales", code: "SALES", isSystem: false, archived: false },
    { id: DEPARTMENT_OPS, name: "Operations", code: "OPS", isSystem: false, archived: false },
  ];
}

export function employeeSummary(overrides: Partial<EmployeeSummary> = {}): EmployeeSummary {
  return {
    id: RIYA_ID,
    userId: uid(110),
    name: "Riya Sharma",
    email: "riya@example.test",
    designation: "Sales executive",
    employeeCode: "GB-014",
    status: "ACTIVE",
    isOwner: false,
    primaryDepartment: { id: DEPARTMENT_SALES, name: "Sales" },
    lastLoginAt: "2026-12-05T08:30:00.000Z",
    createdAt: "2026-06-01T09:00:00.000Z",
    ...overrides,
  };
}

export function employeeDetail(overrides: Partial<EmployeeDetail> = {}): EmployeeDetail {
  return {
    ...employeeSummary(),
    phoneE164: "+919876543210",
    managerId: null,
    joinDate: "2026-04-01",
    templateAppliedId: null,
    departments: [{ departmentId: DEPARTMENT_SALES, departmentName: "Sales", isPrimary: true }],
    ...overrides,
  };
}

/** The owner, who is also the signed-in test user (see makeUser in fixtures.ts). */
export function ownerSummary(): EmployeeSummary {
  return employeeSummary({
    id: IDS.employee,
    userId: IDS.user,
    name: "Asha Verma",
    email: "owner@example.test",
    designation: null,
    employeeCode: null,
    isOwner: true,
    primaryDepartment: { id: IDS.department, name: "Operations" },
  });
}

export function accessConfig(overrides: Partial<EmployeeAccessConfig> = {}): EmployeeAccessConfig {
  return {
    employeeId: RIYA_ID,
    isOwner: false,
    grants: [
      grant("crm", "view", "department"),
      grant("crm", "create", "own"),
      grant("customers", "view", "department"),
      grant("hotels", "view", "all"),
    ],
    sensitive: [],
    maxDiscountBps: 1000,
    templateAppliedId: null,
    permissionsVersion: 4,
    updatedAt: "2026-11-20T10:00:00.000Z",
    updatedById: IDS.user,
    ...overrides,
  };
}

export function activationStatus(
  overrides: Partial<{
    status: EmployeeSummary["status"];
    hasPassword: boolean;
    totpEnabled: boolean;
    lastLoginAt: string | null;
    latestInvitation: {
      issuedAt: string;
      expiresAt: string;
      state: "PENDING" | "EXPIRED" | "USED" | "REVOKED";
    } | null;
  }> = {},
) {
  return {
    employeeId: RIYA_ID,
    status: "ACTIVE" as EmployeeSummary["status"],
    hasPassword: true,
    totpEnabled: true,
    lastLoginAt: "2026-12-05T08:30:00.000Z",
    latestInvitation: null,
    ...overrides,
  };
}

export function templates() {
  return [
    {
      id: TEMPLATE_ID,
      name: "Sales executive",
      description: "Standard sales access",
      isSystem: false,
      grants: [grant("crm", "view", "department")],
      sensitive: [] as SensitivePermission[],
      maxDiscountBps: 500,
      appliedToEmployees: 3,
      updatedAt: "2026-10-01T10:00:00.000Z",
    },
  ];
}

/** A preview as the API would compute it: the change comes from the same diff the API uses. */
export function previewFor(
  current: EmployeeAccessConfig,
  proposed: { grants: PermissionGrant[]; sensitive: SensitivePermission[]; maxDiscountBps: number },
  overrides: Partial<{
    violations: { code: "GRANT_EXCEEDS_ACTOR"; key: string; scope: Scope }[];
    sessionsWillBeRevoked: boolean;
    secondFactorRequiredAfter: boolean;
    currentPermissionsVersion: number;
  }> = {},
) {
  const currentSnapshot = {
    grants: current.grants,
    sensitive: current.sensitive,
    maxDiscountBps: current.maxDiscountBps,
  };
  // Only the three snapshot fields: the request body also carries `source`, which the response must not echo.
  const proposedSnapshot = {
    grants: proposed.grants,
    sensitive: proposed.sensitive,
    maxDiscountBps: proposed.maxDiscountBps,
  };
  return {
    current: currentSnapshot,
    proposed: proposedSnapshot,
    change: diffAccess(currentSnapshot, proposedSnapshot),
    violations: [],
    secondFactorRequiredAfter: false,
    sessionsWillBeRevoked: false,
    currentPermissionsVersion: current.permissionsVersion,
    ...overrides,
  };
}

export function pageOf<T>(items: T[], total = items.length, page = 1) {
  return { items, page, pageSize: 25, total };
}

// ---- Assignments, audit log and access review (FE-002 part 3) -------------------------------

export const ASSIGNMENT_CUSTOMER_ID = uid(40);
export const ASSIGNMENT_HOTEL_ID = uid(43);
export const ASSIGNMENT_ENDED_ID = uid(45);
export const RECORD_CUSTOMER_ID = uid(41);
export const RECORD_HOTEL_ID = uid(44);
export const RECORD_ENQUIRY_ID = uid(46);

/** An assignment as the list endpoint returns it (assignmentWithNamesSchema). */
export function assignmentRow(overrides: Partial<ResourceAssignment & AssignmentExtras> = {}) {
  return {
    id: ASSIGNMENT_CUSTOMER_ID,
    resourceType: "CUSTOMER" as const,
    resourceId: RECORD_CUSTOMER_ID,
    employeeId: RIYA_ID,
    role: "PRIMARY" as const,
    assignedById: IDS.user,
    assignedAt: "2026-11-01T10:00:00.000Z",
    unassignedAt: null,
    employeeName: "Riya Sharma",
    reason: "Handles the account",
    ...overrides,
  };
}

interface AssignmentExtras {
  employeeName: string;
  reason: string | null;
}

/** Riya's assignments: two active (customer, hotel) and one ended (enquiry). */
export function riyaAssignments() {
  return [
    assignmentRow(),
    assignmentRow({
      id: ASSIGNMENT_HOTEL_ID,
      resourceType: "HOTEL",
      resourceId: RECORD_HOTEL_ID,
      role: "SECONDARY",
      reason: null,
    }),
    assignmentRow({
      id: ASSIGNMENT_ENDED_ID,
      resourceType: "ENQUIRY",
      resourceId: RECORD_ENQUIRY_ID,
      assignedAt: "2026-10-02T09:00:00.000Z",
      unassignedAt: "2026-11-20T12:00:00.000Z",
      reason: "Enquiry closed",
    }),
  ];
}

/** An audit event as the API returns it (auditEventSchema). */
export function auditEvent(overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    id: uid(50),
    at: "2026-12-04T09:15:00.000Z",
    action: "PERMISSIONS_CHANGED",
    category: "permissions",
    module: "employees",
    actorUserId: IDS.user,
    actorName: "Asha Verma",
    entityType: "Employee",
    entityId: RIYA_ID,
    before: { maxDiscountBps: 500 },
    after: { maxDiscountBps: 1000 },
    reason: "Quarterly review",
    requestId: "req-audit-0001",
    ...overrides,
  };
}

/** The access review for one employee (GET /access-review/employees/:id). */
export function accessReview(overrides: Record<string, unknown> = {}) {
  return {
    employee: employeeDetail(),
    effective: {
      isOwner: false,
      grants: accessConfig().grants,
      sensitive: ["sensitive.hotel_rates"],
      maxDiscountBps: 1000,
      permissionsVersion: 4,
      secondFactorRequired: false,
      totpEnabled: true,
      activeSessions: 2,
    },
    assignments: [assignmentRow()],
    lastReview: null,
    permissionHistory: [auditEvent()],
    ...overrides,
  };
}
