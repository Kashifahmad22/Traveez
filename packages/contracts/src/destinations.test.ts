import { describe, expect, it } from "vitest";
import { AUDIT_ACTIONS } from "./admin.js";
import {
  DESTINATIONS_ROUTES,
  createDestinationRequestSchema,
  destinationOptionSchema,
  destinationOptionsQuerySchema,
  destinationParentAllowed,
  destinationPath,
  destinationSchema,
  isDomesticCountry,
  updateDestinationRequestSchema,
} from "./destinations.js";
import { PERMISSION_KEYS } from "./permissions.js";

const ID = "0193a9f2-6c1e-7b3a-9f00-000000000001";
const NOW = "2026-12-22T10:00:00.000Z";

describe("createDestinationRequestSchema", () => {
  it("a country names its ISO code and has no parent", () => {
    expect(
      createDestinationRequestSchema.safeParse({
        type: "COUNTRY",
        name: "India",
        countryCode: "IN",
      }).success,
    ).toBe(true);
    expect(
      createDestinationRequestSchema.safeParse({ type: "COUNTRY", name: "India" }).success,
    ).toBe(false);
    expect(
      createDestinationRequestSchema.safeParse({
        type: "COUNTRY",
        name: "India",
        countryCode: "IN",
        parentId: ID,
      }).success,
    ).toBe(false);
    expect(
      createDestinationRequestSchema.safeParse({
        type: "COUNTRY",
        name: "India",
        countryCode: "in",
      }).success,
    ).toBe(false);
  });

  it("anything below a country has a parent and takes the parent's country (no code sent)", () => {
    expect(
      createDestinationRequestSchema.safeParse({ type: "STATE", name: "Goa", parentId: ID })
        .success,
    ).toBe(true);
    expect(createDestinationRequestSchema.safeParse({ type: "CITY", name: "Panaji" }).success).toBe(
      false,
    );
    expect(
      createDestinationRequestSchema.safeParse({
        type: "CITY",
        name: "Panaji",
        parentId: ID,
        countryCode: "IN",
      }).success,
    ).toBe(false);
  });

  it("trims names, refuses blank and over-long ones, caps aliases", () => {
    const r = createDestinationRequestSchema.parse({
      type: "STATE",
      name: "  Goa ",
      parentId: ID,
      aliases: [" Gomantak "],
    });
    expect(r.name).toBe("Goa");
    expect(r.aliases).toEqual(["Gomantak"]);
    expect(
      createDestinationRequestSchema.safeParse({ type: "STATE", name: " ", parentId: ID }).success,
    ).toBe(false);
    expect(
      createDestinationRequestSchema.safeParse({
        type: "STATE",
        name: "x".repeat(81),
        parentId: ID,
      }).success,
    ).toBe(false);
    expect(
      createDestinationRequestSchema.safeParse({
        type: "STATE",
        name: "Goa",
        parentId: ID,
        aliases: Array.from({ length: 11 }, (_, i) => `a${i}`),
      }).success,
    ).toBe(false);
  });

  it("aliases default to none", () => {
    expect(
      createDestinationRequestSchema.parse({ type: "STATE", name: "Goa", parentId: ID }).aliases,
    ).toEqual([]);
  });
});

describe("updateDestinationRequestSchema", () => {
  it("needs a change besides the version; type and country never change", () => {
    expect(updateDestinationRequestSchema.safeParse({ expectedVersion: 1 }).success).toBe(false);
    expect(
      updateDestinationRequestSchema.safeParse({ expectedVersion: 1, name: "North Goa" }).success,
    ).toBe(true);
    expect(
      updateDestinationRequestSchema.safeParse({ expectedVersion: 1, type: "CITY" }).success,
    ).toBe(false);
    expect(
      updateDestinationRequestSchema.safeParse({ expectedVersion: 1, countryCode: "IN" }).success,
    ).toBe(false);
  });
});

describe("hierarchy helpers", () => {
  it("a parent ranks strictly above its child", () => {
    expect(destinationParentAllowed("COUNTRY", "STATE")).toBe(true);
    expect(destinationParentAllowed("COUNTRY", "CITY")).toBe(true);
    expect(destinationParentAllowed("STATE", "AREA")).toBe(true);
    expect(destinationParentAllowed("CITY", "CITY")).toBe(false);
    expect(destinationParentAllowed("AREA", "CITY")).toBe(false);
    expect(destinationParentAllowed("STATE", "COUNTRY")).toBe(false);
  });

  it("domestic means India", () => {
    expect(isDomesticCountry("IN")).toBe(true);
    expect(isDomesticCountry("AE")).toBe(false);
  });

  it("the path reads from the place up to its country", () => {
    expect(destinationPath(["Calangute", "Goa", "India"])).toBe("Calangute, Goa, India");
    expect(destinationPath(["India"])).toBe("India");
  });
});

describe("responses, picker and routes", () => {
  const row = {
    id: ID,
    type: "STATE",
    name: "Goa",
    aliases: [],
    parent: { id: ID, name: "India", type: "COUNTRY" },
    countryCode: "IN",
    isDomestic: true,
    path: "Goa, India",
    activeChildCount: 3,
    archived: false,
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  };

  it("management rows and picker options are strict", () => {
    expect(destinationSchema.safeParse(row).success).toBe(true);
    expect(destinationSchema.safeParse({ ...row, ownerId: ID }).success).toBe(false);
    const option = { id: ID, type: "STATE", name: "Goa", path: "Goa, India", isDomestic: true };
    expect(destinationOptionSchema.safeParse(option).success).toBe(true);
    expect(destinationOptionSchema.safeParse({ ...option, aliases: [] }).success).toBe(false);
  });

  it("the picker needs a search term and caps results at 20", () => {
    expect(destinationOptionsQuerySchema.safeParse({}).success).toBe(false);
    expect(destinationOptionsQuerySchema.parse({ q: " go " })).toEqual({ q: "go", limit: 10 });
    expect(destinationOptionsQuerySchema.safeParse({ q: "go", limit: "21" }).success).toBe(false);
  });

  it("management uses settings keys; the picker uses enquiries.view", () => {
    for (const r of DESTINATIONS_ROUTES) expect(PERMISSION_KEYS).toContain(r.permission);
    const picker = DESTINATIONS_ROUTES.find((r) => r.path === "/destinations/options");
    expect(picker?.permission).toBe("enquiries.view");
    for (const r of DESTINATIONS_ROUTES.filter((x) => x.path !== "/destinations/options"))
      expect(r.permission.startsWith("settings.")).toBe(true);
  });

  it("audit actions are registered", () => {
    for (const a of [
      "DESTINATION_CREATED",
      "DESTINATION_UPDATED",
      "DESTINATION_ARCHIVED",
      "DESTINATION_RESTORED",
    ])
      expect(AUDIT_ACTIONS[a as keyof typeof AUDIT_ACTIONS]).toEqual({
        category: "suppliers",
        module: "settings",
      });
  });
});
