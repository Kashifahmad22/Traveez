import { describe, expect, it } from "vitest";
import {
  currentUserSchema,
  hasPermission,
  hasSensitive,
  scopeFor,
  type CurrentUser,
} from "./me.js";

const salesExec = {
  userId: "0193a9f2-6c1e-7b3a-9f00-0000000000a1",
  employeeId: "0193a9f2-6c1e-7b3a-9f00-0000000000b1",
  name: "Aman Verma",
  email: "aman@example.com",
  status: "ACTIVE",
  isOwner: false,
  primaryDepartment: { id: "0193a9f2-6c1e-7b3a-9f00-0000000000d1", name: "Sales" },
  departments: [
    {
      departmentId: "0193a9f2-6c1e-7b3a-9f00-0000000000d1",
      departmentName: "Sales",
      isPrimary: true,
    },
  ],
  permissions: [
    { key: "customers.view", scope: "assigned" },
    { key: "quotations.create", scope: "assigned" },
    { key: "reports.view", scope: "own" },
  ],
  sensitive: [],
  maxDiscountBps: 500,
  permissionsVersion: 4,
  sessionExpiresAt: "2026-12-06T20:00:00Z",
} as const;

describe("current user schema", () => {
  it("parses a valid sales executive", () => {
    expect(currentUserSchema.safeParse(salesExec).success).toBe(true);
  });

  it("rejects credential or internal fields (strict schema prevents leaks)", () => {
    for (const leak of ["passwordHash", "totpSecret", "sessionToken", "sessionId"]) {
      const r = currentUserSchema.safeParse({ ...salesExec, [leak]: "secret" });
      expect(r.success, leak).toBe(false);
    }
  });

  it("rejects unknown or legacy permission keys and invalid scopes", () => {
    expect(
      currentUserSchema.safeParse({
        ...salesExec,
        permissions: [{ key: "pricing.view_cost", scope: "all" }],
      }).success,
    ).toBe(false);
    expect(
      currentUserSchema.safeParse({
        ...salesExec,
        permissions: [{ key: "customers.view", scope: "team" }],
      }).success,
    ).toBe(false);
    expect(
      currentUserSchema.safeParse({
        ...salesExec,
        permissions: [
          { key: "customers.view", scope: "own" },
          { key: "customers.view", scope: "all" },
        ],
      }).success,
    ).toBe(false);
  });

  it("rejects unknown sensitive keys and invalid status", () => {
    expect(
      currentUserSchema.safeParse({ ...salesExec, sensitive: ["sensitive.everything"] }).success,
    ).toBe(false);
    expect(currentUserSchema.safeParse({ ...salesExec, status: "GOD_MODE" }).success).toBe(false);
  });
});

describe("permission helpers", () => {
  const user = currentUserSchema.parse(salesExec);
  const owner: CurrentUser = { ...user, isOwner: true, permissions: [], sensitive: [] };

  it("scope checks respect ordering", () => {
    expect(scopeFor(user, "customers.view")).toBe("assigned");
    expect(hasPermission(user, "customers.view")).toBe(true);
    expect(hasPermission(user, "customers.view", "own")).toBe(true);
    expect(hasPermission(user, "customers.view", "all")).toBe(false);
    expect(hasPermission(user, "hotels.view")).toBe(false);
  });

  it("sales has no sensitive access; owner has everything implicitly", () => {
    expect(hasSensitive(user, "sensitive.hotel_rates")).toBe(false);
    expect(hasSensitive(owner, "sensitive.margins")).toBe(true);
    expect(hasPermission(owner, "settings.edit", "all")).toBe(true);
  });
});
