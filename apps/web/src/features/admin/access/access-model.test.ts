import { MODULE_ACTIONS, MODULES, SENSITIVE_PERMISSIONS, diffAccess } from "@ghar/contracts";
import { describe, expect, it } from "vitest";
import {
  MODULE_LABELS,
  SENSITIVE_LABELS,
  bpsToPercentText,
  describeViolation,
  draftFrom,
  grantsFrom,
  percentTextToBps,
  snapshotFrom,
  withGrant,
  withSensitive,
} from "./access-model";

const empty = { grants: [], sensitive: [], maxDiscountBps: 0 };

describe("access model", () => {
  it("has a label for every contract module and sensitive key (no second registry)", () => {
    expect(Object.keys(MODULE_LABELS).sort()).toEqual([...MODULES].sort());
    expect(Object.keys(SENSITIVE_LABELS).sort()).toEqual([...SENSITIVE_PERMISSIONS].sort());
  });

  it("round-trips grants in registry order", () => {
    const snap = {
      grants: [
        { module: "hotels" as const, action: "view" as const, scope: "all" as const },
        { module: "customers" as const, action: "edit" as const, scope: "own" as const },
      ],
      sensitive: ["sensitive.margins" as const, "sensitive.supplier_costs" as const],
      maxDiscountBps: 500,
    };
    const out = snapshotFrom(draftFrom(snap));
    expect(out.grants.map((g) => `${g.module}.${g.action}`)).toEqual([
      "customers.edit",
      "hotels.view",
    ]);
    expect(out.sensitive).toEqual(["sensitive.supplier_costs", "sensitive.margins"]);
    expect(diffAccess(snap, out).added).toEqual([]);
  });

  it("refuses to create an action the module does not have", () => {
    expect(MODULE_ACTIONS.dashboard).toEqual(["view"]);
    const d = withGrant(draftFrom(empty), "dashboard", "edit", "all");
    expect(grantsFrom(d)).toEqual([]);
  });

  it("adds, changes and removes grants and sensitive keys", () => {
    let d = withGrant(draftFrom(empty), "customers", "view", "own");
    d = withGrant(d, "customers", "view", "department");
    d = withSensitive(d, "sensitive.profit", true);
    expect(snapshotFrom(d)).toEqual({
      grants: [{ module: "customers", action: "view", scope: "department" }],
      sensitive: ["sensitive.profit"],
      maxDiscountBps: 0,
    });
    d = withGrant(d, "customers", "view", null);
    d = withSensitive(d, "sensitive.profit", false);
    expect(snapshotFrom(d)).toEqual(empty);
  });

  it("converts discount percent text without floating point", () => {
    expect(percentTextToBps("12.5")).toBe(1250);
    expect(percentTextToBps("0.05")).toBe(5);
    expect(percentTextToBps("100")).toBe(10_000);
    expect(percentTextToBps("100.01")).toBeUndefined();
    expect(percentTextToBps("1.234")).toBeUndefined();
    expect(percentTextToBps("-1")).toBeUndefined();
    expect(percentTextToBps("abc")).toBeUndefined();
    expect(bpsToPercentText(1250)).toBe("12.5");
    expect(bpsToPercentText(1205)).toBe("12.05");
    expect(bpsToPercentText(1000)).toBe("10");
    expect(bpsToPercentText(5)).toBe("0.05");
  });

  it("explains every delegation violation code", () => {
    expect(
      describeViolation({ code: "GRANT_EXCEEDS_ACTOR", key: "finance.view", scope: "all" }),
    ).toContain("finance.view");
    expect(describeViolation({ code: "SENSITIVE_NOT_HELD", key: "sensitive.margins" })).toContain(
      "sensitive.margins",
    );
    expect(describeViolation({ code: "DISCOUNT_EXCEEDS_ACTOR", maxDiscountBps: 500 })).toContain(
      "5%",
    );
    expect(describeViolation({ code: "SELF_EDIT" })).toMatch(/own access/);
    expect(describeViolation({ code: "TARGET_IS_OWNER" })).toMatch(/owner/);
    expect(describeViolation({ code: "ACTOR_LACKS_EMPLOYEES_EDIT" })).toMatch(/permission/);
  });
});
