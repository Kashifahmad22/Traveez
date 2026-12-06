import type { CurrentUser } from "@ghar/contracts";

/** Valid RFC 9562 UUIDs (version 7, variant 8), as the contract schemas require. */
export const IDS = {
  user: "01970000-0000-7000-8000-000000000001",
  employee: "01970000-0000-7000-8000-000000000002",
  department: "01970000-0000-7000-8000-000000000003",
} as const;

export const TEST_CSRF_TOKEN = "test-csrf-token-0123456789abcdef0123456789";

/** Default user is the owner: isOwner true, no explicit grants (the API implies full access). */
export function makeUser(overrides: Partial<CurrentUser> = {}): CurrentUser {
  return {
    userId: IDS.user,
    employeeId: IDS.employee,
    name: "Asha Verma",
    email: "owner@example.test",
    status: "ACTIVE",
    isOwner: true,
    primaryDepartment: { id: IDS.department, name: "Operations" },
    departments: [{ departmentId: IDS.department, departmentName: "Operations", isPrimary: true }],
    permissions: [],
    sensitive: [],
    maxDiscountBps: 0,
    permissionsVersion: 1,
    sessionExpiresAt: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(),
    ...overrides,
  };
}

/** A non-owner with grants only for the given keys, at scope "all". */
export function makeGrantedUser(keys: readonly string[], overrides: Partial<CurrentUser> = {}) {
  return makeUser({
    isOwner: false,
    email: "staff@example.test",
    name: "Ravi Kumar",
    permissions: keys.map((key) => ({
      key: key as CurrentUser["permissions"][number]["key"],
      scope: "all" as const,
    })),
    ...overrides,
  });
}

export const TEST_OTPAUTH_URL =
  "otpauth://totp/Ghar%20Beyond:owner%40example.test?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Ghar%20Beyond";
export const TEST_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
