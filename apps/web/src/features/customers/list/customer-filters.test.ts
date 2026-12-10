import { describe, expect, it } from "vitest";
import {
  hasActiveCustomerFilters,
  parseCustomerFilters,
  toCustomerExportQuery,
  toCustomerListQuery,
  withCustomerFilters,
} from "./customer-filters";

describe("customer list filters", () => {
  it("reads valid values from the URL", () => {
    const filters = parseCustomerFilters(
      new URLSearchParams(
        "q=%20riya%20&type=CORPORATE&lifecycle=ACTIVE&archived=1&sort=displayName&page=3",
      ),
    );
    expect(filters).toEqual({
      page: 3,
      q: "riya",
      type: "CORPORATE",
      lifecycle: "ACTIVE",
      includeArchived: true,
      sort: "displayName",
    });
  });

  it("falls back to no filter for invalid values", () => {
    const filters = parseCustomerFilters(
      new URLSearchParams("type=BOGUS&lifecycle=&page=0&sort=-id"),
    );
    expect(filters).toMatchObject({
      page: 1,
      type: undefined,
      lifecycle: undefined,
      sort: "-updatedAt",
      includeArchived: false,
    });
  });

  it("builds the contract query: page size 25, boolean archived flag", () => {
    const query = toCustomerListQuery(
      parseCustomerFilters(new URLSearchParams("q=meera&archived=1")),
    );
    expect(query).toMatchObject({
      page: 1,
      pageSize: 25,
      q: "meera",
      includeArchived: true,
      sort: "-updatedAt",
    });
  });

  it("removes keys whose patch value is empty and resets nothing else", () => {
    const params = withCustomerFilters(new URLSearchParams("q=meera&type=INDIVIDUAL&page=4"), {
      type: undefined,
      page: undefined,
    });
    expect(params.toString()).toBe("q=meera");
  });

  it("counts archived and search as active filters, sort is not a filter", () => {
    expect(
      hasActiveCustomerFilters(parseCustomerFilters(new URLSearchParams("sort=displayName"))),
    ).toBe(false);
    expect(hasActiveCustomerFilters(parseCustomerFilters(new URLSearchParams("archived=1")))).toBe(
      true,
    );
  });
});

describe("customer export query (CRM-6)", () => {
  it("keeps the list filters and drops page, page size and sort", () => {
    const filters = parseCustomerFilters(
      new URLSearchParams(
        "q=riya&type=CORPORATE&lifecycle=ACTIVE&archived=1&page=4&sort=displayName",
      ),
    );
    const query = toCustomerExportQuery(filters);
    expect(query).toEqual({
      q: "riya",
      type: "CORPORATE",
      lifecycle: "ACTIVE",
      includeArchived: true,
    });
    expect(query).not.toHaveProperty("page");
    expect(query).not.toHaveProperty("pageSize");
    expect(query).not.toHaveProperty("sort");
  });

  it("sends no filter keys when none are set", () => {
    expect(toCustomerExportQuery(parseCustomerFilters(new URLSearchParams("")))).toEqual({
      includeArchived: false,
    });
  });
});
