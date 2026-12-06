import {
  diffAccess,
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
