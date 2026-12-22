/**
 * SUP-4-BE pure helpers of the managed destination list (D-087): LIKE escaping for the picker and
 * list text, and the management view mapping (path text, domestic flag, active child count).
 */
import { describe, expect, it } from "vitest";
import {
  destinationViewOf,
  escapeLike,
  type DestinationRow,
} from "../src/destinations/destinations-sql";

const row = (over: Partial<DestinationRow> = {}): DestinationRow => ({
  id: "0193a9f2-6c1e-7b3a-9f00-000000000001",
  organizationId: "0193a9f2-6c1e-7b3a-9f00-0000000000aa",
  type: "STATE",
  name: "Goa",
  aliases: ["Gova"],
  parentId: "0193a9f2-6c1e-7b3a-9f00-000000000002",
  countryCode: "IN",
  archivedAt: null,
  version: 3,
  createdAt: new Date("2026-12-01T00:00:00.000Z"),
  updatedAt: new Date("2026-12-02T00:00:00.000Z"),
  parent: { id: "0193a9f2-6c1e-7b3a-9f00-000000000002", name: "India", type: "COUNTRY" },
  _count: { children: 2 },
  ...over,
});

describe("escapeLike", () => {
  it("escapes the wildcards and the escape character, and leaves other text alone", () => {
    expect(escapeLike("50%_off")).toBe("50\\%\\_off");
    expect(escapeLike("a\\b")).toBe("a\\\\b");
    expect(escapeLike("Goa, India")).toBe("Goa, India");
  });
});

describe("destinationViewOf", () => {
  it("derives the domestic flag from the country (IN only), the archive flag and the child count", () => {
    const view = destinationViewOf(row(), "Goa, India");
    expect(view.isDomestic).toBe(true);
    expect(view.archived).toBe(false);
    expect(view.activeChildCount).toBe(2);
    expect(view.path).toBe("Goa, India");
    expect(view.parent).toEqual({
      id: "0193a9f2-6c1e-7b3a-9f00-000000000002",
      name: "India",
      type: "COUNTRY",
    });
  });

  it("a foreign country is not domestic; a country has no parent; an archived place says so", () => {
    const view = destinationViewOf(
      row({
        type: "COUNTRY",
        countryCode: "AE",
        parentId: null,
        parent: null,
        archivedAt: new Date(),
        _count: { children: 0 },
      }),
      "United Arab Emirates",
    );
    expect(view.isDomestic).toBe(false);
    expect(view.parent).toBeNull();
    expect(view.archived).toBe(true);
    expect(view.createdAt).toBe("2026-12-01T00:00:00.000Z");
  });
});
