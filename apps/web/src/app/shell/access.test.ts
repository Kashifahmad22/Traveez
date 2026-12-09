import { PERMISSION_KEYS, SENSITIVE_PERMISSIONS } from "@ghar/contracts";
import { describe, expect, it } from "vitest";
import { makeGrantedUser, makeUser } from "@/test/fixtures";
import { canSee, visibleNav } from "./access";
import { allNavItems, NAV_GROUPS } from "./nav-config";
import { readReturnPath, safeReturnPath } from "@/features/auth/auth-types";

describe("navigation gates", () => {
  it("every nav item resolves to a permission key from the contracts registry", () => {
    expect(allNavItems().length).toBeGreaterThan(0);
    for (const item of allNavItems()) {
      if (!item.requires.ownerOnly) expect(item.requires.key).toMatch(/^[a-z]+\.[a-z]+$/);
    }
  });

  it("owner-only screens stay hidden from a non-owner holding every permission and sensitive key", () => {
    const everything = makeGrantedUser([...PERMISSION_KEYS], {
      sensitive: [...SENSITIVE_PERMISSIONS],
    });
    const visible = visibleNav(everything).flatMap((g) => g.items.map((i) => i.to));
    expect(visible).toContain("/team/employees");
    expect(visible).not.toContain("/team/audit");
    expect(visible).not.toContain("/team/access-review");
    expect(canSee(everything, { ownerOnly: true })).toBe(false);
    expect(canSee(makeUser(), { ownerOnly: true })).toBe(true);
  });

  it("the owner sees all six groups and all items", () => {
    const groups = visibleNav(makeUser());
    expect(groups.map((g) => g.label)).toEqual(NAV_GROUPS.map((g) => g.label));
    expect(groups.flatMap((g) => g.items)).toHaveLength(allNavItems().length);
  });

  it("groups with no visible item are dropped", () => {
    const groups = visibleNav(makeGrantedUser(["hotels.view"]));
    expect(groups.map((g) => g.label)).toEqual(["Catalog"]);
    expect(groups[0]?.items.map((i) => i.label)).toEqual(["Hotel suppliers", "Hotel properties"]);
  });

  it("sensitive keys are required in addition to the read key", () => {
    const reportItem = allNavItems().find((i) => i.to === "/finance/reports");
    expect(reportItem).toBeDefined();
    if (!reportItem) return;
    expect(canSee(makeGrantedUser(["reports.view"]), reportItem.requires)).toBe(false);
    expect(
      canSee(
        makeGrantedUser(["reports.view"], { sensitive: ["sensitive.financial_reports"] }),
        reportItem.requires,
      ),
    ).toBe(true);
  });
});

describe("return paths", () => {
  it("accepts in-app paths only", () => {
    expect(safeReturnPath("/finance")).toBe("/finance");
    expect(safeReturnPath("/sales/enquiries?page=2")).toBe("/sales/enquiries?page=2");
    expect(safeReturnPath("//evil.example")).toBeUndefined();
    expect(safeReturnPath("https://evil.example")).toBeUndefined();
    expect(safeReturnPath("/\\evil")).toBeUndefined();
    expect(safeReturnPath("/login")).toBeUndefined();
    expect(safeReturnPath("/login/verify")).toBeUndefined();
    expect(safeReturnPath("/activate")).toBeUndefined();
  });

  it("reads the intended path from router state", () => {
    expect(readReturnPath({ from: "/trips/bookings" })).toBe("/trips/bookings");
    expect(readReturnPath(null)).toBeUndefined();
    expect(readReturnPath({ from: 42 })).toBeUndefined();
  });
});
