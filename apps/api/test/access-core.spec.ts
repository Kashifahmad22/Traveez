import { describe, expect, it } from "vitest";
import type { PermissionKey, Scope, SensitivePermission } from "@ghar/contracts";
import {
  can,
  canAccessRecord,
  hasSensitive,
  projectFields,
  scopeFilter,
  scopeWhere,
  validateAccessChange,
  visibleSupplierCategories,
  type Principal,
  type ScopedRecord,
} from "../src/access/access-core";

const ORG = "org-1";
function principal(
  employeeId: string,
  grants: [PermissionKey, Scope][] = [],
  sensitive: SensitivePermission[] = [],
  extra: Partial<Principal> = {},
): Principal {
  return {
    userId: `u-${employeeId}`,
    employeeId,
    organizationId: ORG,
    isOwner: false,
    departmentIds: ["dept-sales"],
    grants: new Map(grants),
    sensitive: new Set(sensitive),
    maxDiscountBps: 0,
    permissionsVersion: 1,
    ...extra,
  };
}
const owner = principal("O", [], [], { isOwner: true });
const newbie = principal("N");
const s1 = principal("S1", [
  ["customers.view", "assigned"],
  ["quotations.view", "assigned"],
]);
const h1 = principal(
  "H1",
  [
    ["hotels.view", "assigned"],
    ["hotels.edit", "assigned"],
  ],
  ["sensitive.hotel_rates"],
  {
    departmentIds: ["dept-hotels"],
  },
);
const t1 = principal(
  "T1",
  [
    ["transport.view", "assigned"],
    ["suppliers.view", "all"],
  ],
  ["sensitive.transport_costs"],
  {
    departmentIds: ["dept-transport"],
  },
);

function rec(over: Partial<ScopedRecord>): ScopedRecord {
  return {
    organizationId: ORG,
    ownerId: null,
    createdById: null,
    departmentId: null,
    activeAssigneeIds: [],
    ...over,
  };
}

describe("deny by default", () => {
  it("a new employee holds no permission and no sensitive key", () => {
    expect(can(newbie, "dashboard.view")).toBe(false);
    expect(can(newbie, "customers.view")).toBe(false);
    expect(hasSensitive(newbie, "sensitive.margins")).toBe(false);
    expect(scopeFilter(newbie, "customers.view")).toEqual({ kind: "none" });
  });

  it("the owner has everything implicitly", () => {
    expect(can(owner, "settings.edit")).toBe(true);
    expect(hasSensitive(owner, "sensitive.profit")).toBe(true);
    expect(scopeFilter(owner, "finance.view")).toEqual({ kind: "all" });
  });
});

describe("record scopes", () => {
  const own = principal("E", [["customers.view", "own"]]);
  const assigned = principal("E", [["customers.view", "assigned"]]);
  const dept = principal("E", [["customers.view", "department"]]);
  const all = principal("E", [["customers.view", "all"]]);

  const mine = rec({ ownerId: "E" });
  const createdByMe = rec({ ownerId: "X", createdById: "E" });
  const assignedToMe = rec({ ownerId: "X", activeAssigneeIds: ["E"] });
  const sameDept = rec({ ownerId: "X", departmentId: "dept-sales" });
  const otherDept = rec({ ownerId: "X", departmentId: "dept-hotels" });
  const otherOrg = rec({ organizationId: "org-2", ownerId: "E" });

  it.each([
    ["own", own, [true, true, false, false, false]],
    ["assigned", assigned, [true, true, true, false, false]],
    ["department", dept, [true, true, true, true, false]],
    ["all", all, [true, true, true, true, true]],
  ] as const)("scope %s", (_name, p, expected) => {
    const got = [mine, createdByMe, assignedToMe, sameDept, otherDept].map((r) =>
      canAccessRecord(p, "customers.view", r),
    );
    expect(got).toEqual(expected);
  });

  it("never crosses organizations, even with scope all or owner", () => {
    expect(canAccessRecord(all, "customers.view", otherOrg)).toBe(false);
    expect(canAccessRecord(owner, "customers.view", otherOrg)).toBe(false);
  });

  it("S1 cannot see S2's customer (cross-employee isolation)", () => {
    expect(
      canAccessRecord(s1, "customers.view", rec({ ownerId: "S2", departmentId: "dept-sales" })),
    ).toBe(false);
  });

  it("scopeWhere always pins organization and only widens per scope", () => {
    expect(scopeWhere(owner, "customers.view")).toEqual({ organizationId: ORG });
    expect(scopeWhere(newbie, "customers.view")).toEqual({ organizationId: ORG, id: { in: [] } });
    expect(scopeWhere(own, "customers.view", ["c9"])).toEqual({
      organizationId: ORG,
      OR: [{ ownerId: "E" }, { createdById: "E" }],
    });
    expect(scopeWhere(assigned, "customers.view", ["c9"])).toEqual({
      organizationId: ORG,
      OR: [{ ownerId: "E" }, { createdById: "E" }, { id: { in: ["c9"] } }],
    });
    expect(scopeWhere(dept, "customers.view", [])).toEqual({
      organizationId: ORG,
      OR: [{ ownerId: "E" }, { createdById: "E" }, { departmentId: { in: ["dept-sales"] } }],
    });
  });

  it("scope is per action", () => {
    const p = principal(
      "H",
      [
        ["hotels.view", "department"],
        ["hotels.edit", "assigned"],
      ],
      [],
      { departmentIds: ["d"] },
    );
    const r = rec({ ownerId: "X", departmentId: "d" });
    expect(canAccessRecord(p, "hotels.view", r)).toBe(true);
    expect(canAccessRecord(p, "hotels.edit", r)).toBe(false);
  });
});

describe("hotel vs transport isolation", () => {
  it("transport manager never sees HOTEL suppliers even with suppliers.view=all", () => {
    const cats = visibleSupplierCategories(t1, "view");
    expect(cats).toContain("TRANSPORT");
    expect(cats).toContain("ACTIVITY");
    expect(cats).not.toContain("HOTEL");
    expect(can(t1, "hotels.view")).toBe(false);
  });

  it("hotel manager never sees TRANSPORT vendors", () => {
    const cats = visibleSupplierCategories(h1, "view");
    expect(cats).toEqual(["HOTEL"]);
    expect(can(h1, "transport.view")).toBe(false);
  });

  it("owner sees all categories; new employee sees none", () => {
    expect(visibleSupplierCategories(owner, "view")).toHaveLength(8);
    expect(visibleSupplierCategories(newbie, "view")).toEqual([]);
  });
});

describe("sensitive field projection", () => {
  const line = {
    description: "Hotel Sea View, 4N",
    sellExTaxPaise: "4200000",
    costPaise: "3500000",
    marginPaise: "700000",
  };
  const rules = {
    costPaise: ["sensitive.hotel_rates"],
    marginPaise: ["sensitive.margins"],
  } as const;

  it("sales sees selling price only; cost and margin keys are absent (not null)", () => {
    const out = projectFields(s1, line, rules);
    expect(out).toEqual({ description: "Hotel Sea View, 4N", sellExTaxPaise: "4200000" });
    expect("costPaise" in out).toBe(false);
    expect(JSON.stringify(out)).not.toMatch(/cost|margin/i);
  });

  it("hotel_rates alone shows cost but not margin", () => {
    const out = projectFields(h1, line, rules);
    expect(out.costPaise).toBe("3500000");
    expect("marginPaise" in out).toBe(false);
  });

  it("fields requiring several keys need all of them", () => {
    const out = projectFields(
      h1,
      { totalCostPaise: "1" },
      { totalCostPaise: ["sensitive.hotel_rates", "sensitive.transport_costs"] },
    );
    expect(out).toEqual({});
    expect(projectFields(owner, line, rules)).toEqual(line);
  });
});

describe("delegation guard", () => {
  const delegated = principal(
    "D",
    [
      ["employees.edit", "department"],
      ["hotels.view", "department"],
    ],
    ["sensitive.hotel_rates"],
    {
      maxDiscountBps: 500,
    },
  );
  const empty = { grants: [], sensitive: [], maxDiscountBps: 0 };
  const target = { employeeId: "E9", isOwner: false };

  it("nobody edits the owner's access", () => {
    expect(
      validateAccessChange({
        actor: owner,
        target: { employeeId: "O", isOwner: true },
        before: empty,
        after: empty,
      }),
    ).toEqual([{ code: "TARGET_IS_OWNER" }]);
  });

  it("owner may grant anything to others", () => {
    const after = {
      grants: [{ module: "finance", action: "approve", scope: "all" }] as const,
      sensitive: ["sensitive.profit"] as const,
      maxDiscountBps: 2000,
    };
    expect(validateAccessChange({ actor: owner, target, before: empty, after })).toEqual([]);
  });

  it("employee without employees.edit cannot change access; no self-edit", () => {
    expect(validateAccessChange({ actor: s1, target, before: empty, after: empty })[0]?.code).toBe(
      "ACTOR_LACKS_EMPLOYEES_EDIT",
    );
    expect(
      validateAccessChange({
        actor: delegated,
        target: { employeeId: "D", isOwner: false },
        before: empty,
        after: empty,
      })[0]?.code,
    ).toBe("SELF_EDIT");
  });

  it("delegated admin can grant within own authority only", () => {
    const ok = {
      grants: [{ module: "hotels", action: "view", scope: "assigned" }] as const,
      sensitive: ["sensitive.hotel_rates"] as const,
      maxDiscountBps: 300,
    };
    expect(validateAccessChange({ actor: delegated, target, before: empty, after: ok })).toEqual(
      [],
    );

    const tooWide = {
      grants: [{ module: "hotels", action: "view", scope: "all" }] as const,
      sensitive: [] as const,
      maxDiscountBps: 0,
    };
    expect(
      validateAccessChange({ actor: delegated, target, before: empty, after: tooWide }),
    ).toEqual([{ code: "GRANT_EXCEEDS_ACTOR", key: "hotels.view", scope: "all" }]);

    const notHeld = {
      grants: [{ module: "finance", action: "view", scope: "own" }] as const,
      sensitive: ["sensitive.margins"] as const,
      maxDiscountBps: 900,
    };
    const v = validateAccessChange({ actor: delegated, target, before: empty, after: notHeld })
      .map((x) => x.code)
      .sort();
    expect(v).toEqual(["DISCOUNT_EXCEEDS_ACTOR", "GRANT_EXCEEDS_ACTOR", "SENSITIVE_NOT_HELD"]);
  });

  it("delegated admin cannot remove grants they do not hold themselves", () => {
    const before = {
      grants: [{ module: "finance", action: "view", scope: "all" }] as const,
      sensitive: [] as const,
      maxDiscountBps: 0,
    };
    expect(validateAccessChange({ actor: delegated, target, before, after: empty })[0]?.code).toBe(
      "GRANT_EXCEEDS_ACTOR",
    );
  });
});
