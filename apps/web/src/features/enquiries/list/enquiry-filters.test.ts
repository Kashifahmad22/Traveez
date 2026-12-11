import { describe, expect, it } from "vitest";
import {
  hasActiveEnquiryFilters,
  parseEnquiryFilters,
  toEnquiryExportQuery,
  toEnquiryListQuery,
  withEnquiryFilters,
} from "./enquiry-filters";

describe("enquiry filters: stage and createdFrom (CRM-6)", () => {
  it("reads stage and createdFrom from the URL", () => {
    const filters = parseEnquiryFilters(new URLSearchParams("stage=lead&createdFrom=2026-12-01"));
    expect(filters.stage).toBe("lead");
    expect(filters.createdFrom).toBe("2026-12-01");
    expect(hasActiveEnquiryFilters(filters)).toBe(true);
  });

  it("ignores an unknown stage and a malformed date (no filter, never an error)", () => {
    const filters = parseEnquiryFilters(new URLSearchParams("stage=won&createdFrom=01-12-2026"));
    expect(filters.stage).toBeUndefined();
    expect(filters.createdFrom).toBeUndefined();
    expect(hasActiveEnquiryFilters(filters)).toBe(false);
  });

  it("sends stage and createdFrom on the list request", () => {
    const query = toEnquiryListQuery(
      parseEnquiryFilters(new URLSearchParams("stage=active&createdFrom=2026-12-01")),
    );
    expect(query.stage).toBe("active");
    expect(query.createdFrom).toBe("2026-12-01");
  });

  it("builds the export query from the same filters, without page, page size or sort", () => {
    const filters = parseEnquiryFilters(
      new URLSearchParams("stage=closed&q=goa&page=3&sort=createdAt&createdFrom=2026-12-01"),
    );
    const query = toEnquiryExportQuery(filters);
    expect(query).toMatchObject({
      stage: "closed",
      q: "goa",
      createdFrom: "2026-12-01",
      includeArchived: false,
    });
    expect(query).not.toHaveProperty("page");
    expect(query).not.toHaveProperty("pageSize");
    expect(query).not.toHaveProperty("sort");
  });

  it("clears stage with an empty patch value", () => {
    const next = withEnquiryFilters(new URLSearchParams("stage=lead&page=2"), {
      stage: undefined,
      page: undefined,
    });
    expect(next.has("stage")).toBe(false);
    expect(next.has("page")).toBe(false);
  });
});
