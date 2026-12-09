import { describe, expect, it } from "vitest";
import {
  hasActiveSupplierFilters,
  parseSupplierFilters,
  toSupplierListQuery,
  withSupplierFilters,
} from "./supplier-filters";

describe("supplier list URL state", () => {
  it("reads the defaults when the URL is empty", () => {
    const filters = parseSupplierFilters(new URLSearchParams(), "hotel");
    expect(filters).toEqual({
      page: 1,
      q: "",
      category: undefined,
      gstVerification: undefined,
      includeArchived: false,
      sort: "name",
    });
    expect(hasActiveSupplierFilters(filters)).toBe(false);
  });

  it("ignores a category on the hotel and transport lists, where the route fixes it", () => {
    const params = new URLSearchParams("category=DMC");
    expect(parseSupplierFilters(params, "hotel").category).toBeUndefined();
    expect(parseSupplierFilters(params, "transport").category).toBeUndefined();
    expect(parseSupplierFilters(params, "other").category).toBe("DMC");
  });

  it("falls back to defaults for invalid values, so a hand-edited URL cannot break the page", () => {
    const params = new URLSearchParams("page=-2&sort=bogus&gst=MAYBE&category=NOPE&archived=yes");
    const filters = parseSupplierFilters(params, "other");
    expect(filters.page).toBe(1);
    expect(filters.sort).toBe("name");
    expect(filters.gstVerification).toBeUndefined();
    expect(filters.category).toBeUndefined();
    expect(filters.includeArchived).toBe(false);
  });

  it("builds the contract query with the family's page size and string booleans", () => {
    const query = toSupplierListQuery({
      page: 2,
      q: "sea",
      category: undefined,
      gstVerification: "VERIFIED",
      includeArchived: true,
      sort: "-updatedAt",
    });
    expect(query).toEqual({
      page: 2,
      pageSize: 25,
      q: "sea",
      gstVerification: "VERIFIED",
      includeArchived: true,
      sort: "-updatedAt",
    });
  });

  it("applies a patch and drops keys set to undefined, keeping the rest of the URL", () => {
    const start = new URLSearchParams("q=goa&page=3");
    const next = withSupplierFilters(start, { page: undefined, gst: "UNVERIFIED" });
    expect(next.get("q")).toBe("goa");
    expect(next.has("page")).toBe(false);
    expect(next.get("gst")).toBe("UNVERIFIED");
  });
});
