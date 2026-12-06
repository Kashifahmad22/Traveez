import { describe, expect, it } from "vitest";
import { DEPARTMENT_SALES } from "@/test/admin-fixtures";
import { parseEmployeeFilters, toListQuery, withFilters } from "./employee-filters";

describe("employee filters in the URL", () => {
  it("reads valid values and ignores invalid ones", () => {
    const params = new URLSearchParams(
      `page=3&q=  riya  &status=ACTIVE&departmentId=${DEPARTMENT_SALES}`,
    );
    expect(parseEmployeeFilters(params)).toEqual({
      page: 3,
      q: "riya",
      status: "ACTIVE",
      departmentId: DEPARTMENT_SALES,
    });
    const bad = parseEmployeeFilters(
      new URLSearchParams("page=-4&status=RETIRED&departmentId=not-a-uuid"),
    );
    expect(bad).toEqual({ page: 1, q: "", status: undefined, departmentId: undefined });
  });

  it("builds the list query without empty filter keys", () => {
    expect(toListQuery(parseEmployeeFilters(new URLSearchParams("")))).toEqual({
      page: 1,
      pageSize: 25,
    });
  });

  it("withFilters removes keys set to undefined or empty", () => {
    const next = withFilters(new URLSearchParams("q=a&page=2"), { q: undefined, page: "3" });
    expect(next.toString()).toBe("page=3");
  });
});
