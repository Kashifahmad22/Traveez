import { describe, expect, it } from "vitest";
import {
  RESOURCE_TYPE_MODULE,
  bulkTransferAssignmentsRequestSchema,
  diffAccess,
  employeeAccessConfigSchema,
  isEmptyChange,
  permissionGrantListSchema,
  permissionGrantSchema,
  updateDepartmentMembershipsRequestSchema,
  updateEmployeeAccessRequestSchema,
} from "./access.js";
import { isPermissionKey } from "./permissions.js";

const U1 = "0193a9f2-6c1e-7b3a-9f00-000000000001";
const U2 = "0193a9f2-6c1e-7b3a-9f00-000000000002";
const U3 = "0193a9f2-6c1e-7b3a-9f00-000000000003";

describe("permission grants", () => {
  it("accepts valid module/action/scope", () => {
    expect(
      permissionGrantSchema.parse({ module: "hotels", action: "edit", scope: "assigned" }),
    ).toEqual({
      module: "hotels",
      action: "edit",
      scope: "assigned",
    });
  });

  it("rejects actions that do not exist for the module, unknown scopes and extra fields", () => {
    expect(
      permissionGrantSchema.safeParse({ module: "dashboard", action: "delete", scope: "all" })
        .success,
    ).toBe(false);
    expect(
      permissionGrantSchema.safeParse({ module: "gst", action: "create", scope: "all" }).success,
    ).toBe(false);
    expect(
      permissionGrantSchema.safeParse({ module: "hotels", action: "view", scope: "team" }).success,
    ).toBe(false);
    expect(
      permissionGrantSchema.safeParse({
        module: "hotels",
        action: "view",
        scope: "all",
        sensitive: true,
      }).success,
    ).toBe(false);
  });

  it("rejects duplicate module.action grants in one list", () => {
    const r = permissionGrantListSchema.safeParse([
      { module: "hotels", action: "view", scope: "assigned" },
      { module: "hotels", action: "view", scope: "all" },
    ]);
    expect(r.success).toBe(false);
  });

  it("access update requires a reason and an expected version, and rejects duplicate sensitive keys", () => {
    const req = {
      grants: [{ module: "transport", action: "view", scope: "assigned" }],
      sensitive: ["sensitive.transport_costs"],
      maxDiscountBps: 0,
      expectedPermissionsVersion: 3,
      reason: "Assigned to transport desk",
    };
    expect(updateEmployeeAccessRequestSchema.safeParse(req).success).toBe(true);
    expect(updateEmployeeAccessRequestSchema.safeParse({ ...req, reason: "  ok " }).success).toBe(
      false,
    );
    expect(
      updateEmployeeAccessRequestSchema.safeParse({ ...req, expectedPermissionsVersion: undefined })
        .success,
    ).toBe(false);
    expect(
      updateEmployeeAccessRequestSchema.safeParse({
        ...req,
        sensitive: ["sensitive.margins", "sensitive.margins"],
      }).success,
    ).toBe(false);
    expect(
      updateEmployeeAccessRequestSchema.safeParse({ ...req, maxDiscountBps: 10_001 }).success,
    ).toBe(false);
    expect(
      updateEmployeeAccessRequestSchema.safeParse({ ...req, sensitive: ["sensitive.all"] }).success,
    ).toBe(false);
  });

  it("employee access config parses", () => {
    expect(
      employeeAccessConfigSchema.safeParse({
        employeeId: U1,
        isOwner: false,
        grants: [{ module: "hotels", action: "view", scope: "assigned" }],
        sensitive: ["sensitive.hotel_rates"],
        maxDiscountBps: 0,
        templateAppliedId: null,
        permissionsVersion: 1,
        updatedAt: "2026-12-06T08:00:00Z",
        updatedById: U2,
      }).success,
    ).toBe(true);
  });
});

describe("departments & assignments", () => {
  it("primary department cannot also be additional", () => {
    expect(
      updateDepartmentMembershipsRequestSchema.safeParse({
        primaryDepartmentId: U1,
        additionalDepartmentIds: [U1],
        reason: "Moving to hotels",
      }).success,
    ).toBe(false);
    expect(
      updateDepartmentMembershipsRequestSchema.safeParse({
        primaryDepartmentId: U1,
        additionalDepartmentIds: [U2],
        reason: "Covers ops too",
      }).success,
    ).toBe(true);
  });

  it("bulk transfer requires different employees", () => {
    const base = { resourceTypes: ["CUSTOMER"], reason: "Employee left" };
    expect(
      bulkTransferAssignmentsRequestSchema.safeParse({
        ...base,
        fromEmployeeId: U1,
        toEmployeeId: U1,
      }).success,
    ).toBe(false);
    expect(
      bulkTransferAssignmentsRequestSchema.safeParse({
        ...base,
        fromEmployeeId: U1,
        toEmployeeId: U3,
      }).success,
    ).toBe(true);
  });

  it("every resource type maps to an existing <module>.assign permission", () => {
    for (const mod of Object.values(RESOURCE_TYPE_MODULE))
      expect(isPermissionKey(`${mod}.assign`)).toBe(true);
  });
});

describe("diffAccess", () => {
  it("reports added, removed, scope changes, sensitive changes and discount changes", () => {
    const before = {
      grants: [
        { module: "hotels", action: "view", scope: "assigned" },
        { module: "hotels", action: "edit", scope: "assigned" },
        { module: "dashboard", action: "view", scope: "own" },
      ] as const,
      sensitive: ["sensitive.hotel_rates"] as const,
      maxDiscountBps: 0,
    };
    const after = {
      grants: [
        { module: "hotels", action: "view", scope: "department" },
        { module: "dashboard", action: "view", scope: "own" },
        { module: "transport", action: "view", scope: "assigned" },
      ] as const,
      sensitive: ["sensitive.transport_costs"] as const,
      maxDiscountBps: 500,
    };
    const d = diffAccess(before, after);
    expect(d.added).toEqual([{ module: "transport", action: "view", scope: "assigned" }]);
    expect(d.removed).toEqual([{ module: "hotels", action: "edit", scope: "assigned" }]);
    expect(d.scopeChanged).toEqual([
      { module: "hotels", action: "view", from: "assigned", to: "department" },
    ]);
    expect(d.sensitiveAdded).toEqual(["sensitive.transport_costs"]);
    expect(d.sensitiveRemoved).toEqual(["sensitive.hotel_rates"]);
    expect(d.maxDiscountBps).toEqual({ from: 0, to: 500 });
    expect(isEmptyChange(d)).toBe(false);
  });

  it("identical configs produce an empty change", () => {
    const cfg = {
      grants: [{ module: "crm", action: "view", scope: "own" }] as const,
      sensitive: [],
      maxDiscountBps: 0,
    };
    expect(isEmptyChange(diffAccess(cfg, cfg))).toBe(true);
  });
});
