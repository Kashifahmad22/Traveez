import { describe, expect, it } from "vitest";
import {
  actionGroups,
  changedFields,
  dateRangeError,
  humanizeAction,
  istDayEnd,
  istDayStart,
  parseAuditFilters,
  toAuditQuery,
} from "./audit-model";

describe("audit model", () => {
  it("converts IST calendar days to UTC instants at the day's edges", () => {
    expect(istDayStart("2026-12-01")).toBe("2026-11-30T18:30:00.000Z");
    expect(istDayEnd("2026-12-04")).toBe("2026-12-04T18:29:59.999Z");
  });

  it("ignores invalid URL values instead of sending them", () => {
    const filters = parseAuditFilters(
      new URLSearchParams(
        "category=nope&action=DROP_TABLE&module=bogus&employee=x&from=2026-02-30&to=2026-12-04",
      ),
    );
    expect(filters.category).toBeUndefined();
    expect(filters.action).toBeUndefined();
    expect(filters.module).toBeUndefined();
    expect(filters.employeeId).toBeUndefined();
    expect(filters.from).toBeUndefined();
    expect(filters.to).toBe("2026-12-04");
  });

  it("builds the API query from the filters, with instants for dates", () => {
    const query = toAuditQuery(
      parseAuditFilters(
        new URLSearchParams("category=permissions&action=PERMISSIONS_CHANGED&from=2026-12-01"),
      ),
    );
    expect(query).toEqual({
      category: "permissions",
      action: "PERMISSIONS_CHANGED",
      from: "2026-11-30T18:30:00.000Z",
    });
  });

  it("reports a range where From is after To", () => {
    const filters = parseAuditFilters(new URLSearchParams("from=2026-12-05&to=2026-12-01"));
    expect(dateRangeError(filters)).toBeDefined();
  });

  it("humanises action keys without changing their meaning", () => {
    expect(humanizeAction("PERMISSIONS_CHANGED")).toBe("Permissions changed");
    expect(humanizeAction("LOGIN_FAILED")).toBe("Login failed");
  });

  it("groups registry actions by category", () => {
    const groups = actionGroups();
    const permissions = groups.find((group) => group.category === "permissions");
    expect(permissions?.actions).toEqual(["PERMISSIONS_CHANGED"]);
  });

  it("lists changed top-level fields only for two objects", () => {
    expect(changedFields({ a: 1, b: 2 }, { a: 1, b: 3, c: "x" })).toEqual([
      { key: "b", before: 2, after: 3 },
      { key: "c", before: undefined, after: "x" },
    ]);
    expect(changedFields(null, { a: 1 })).toBeUndefined();
    expect(changedFields([1], [2])).toBeUndefined();
  });
});
