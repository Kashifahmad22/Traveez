import { describe, expect, it } from "vitest";
import { makeGrantedUser } from "@/test/fixtures";
import { visibleNav } from "./access";

function labels(keys: readonly string[]): string[] {
  return visibleNav(makeGrantedUser(keys)).flatMap((group) =>
    group.items.map((item) => item.label),
  );
}

describe("customer navigation gating", () => {
  it("shows Customers only with customers.view", () => {
    expect(labels(["customers.view"])).toContain("Customers");
    expect(labels(["customers.create"])).not.toContain("Customers");
    expect(labels([])).not.toContain("Customers");
  });

  it("shows My access requests only with customers.create", () => {
    expect(labels(["customers.create"])).toContain("My access requests");
    expect(labels(["customers.view"])).not.toContain("My access requests");
  });

  it("shows the approver queue only with customers.assign", () => {
    expect(labels(["customers.assign"])).toContain("Access requests");
    expect(labels(["customers.view", "customers.create"])).not.toContain("Access requests");
  });

  it("hides the whole Sales group for a user with no customer grants", () => {
    const groups = visibleNav(makeGrantedUser([])).map((group) => group.label);
    expect(groups).not.toContain("Sales");
  });
});
