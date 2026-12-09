import { describe, expect, it } from "vitest";
import { visibleNav } from "@/app/shell/access";
import { makeGrantedUser } from "@/test/fixtures";

function labels(keys: readonly string[]): string[] {
  return visibleNav(makeGrantedUser(keys)).flatMap((group) =>
    group.items.map((item) => item.label),
  );
}

describe("catalogue navigation gating", () => {
  it("shows Hotel suppliers and Hotel properties only with hotels.view", () => {
    expect(labels(["hotels.view"])).toEqual(
      expect.arrayContaining(["Hotel suppliers", "Hotel properties"]),
    );
    expect(labels(["transport.view"])).not.toContain("Hotel properties");
    expect(labels(["hotels.create"])).not.toContain("Hotel properties");
  });

  it("shows Transport vendors and Vehicles only with transport.view", () => {
    expect(labels(["transport.view"])).toEqual(
      expect.arrayContaining(["Transport vendors", "Vehicles"]),
    );
    expect(labels(["hotels.view"])).not.toContain("Vehicles");
    expect(labels(["transport.create"])).not.toContain("Vehicles");
  });

  it("shows the hotel and vehicle picker only with itineraries.create", () => {
    expect(labels(["itineraries.create"])).toContain("Hotel & vehicle picker");
    expect(labels(["itineraries.view"])).not.toContain("Hotel & vehicle picker");
    expect(labels(["hotels.view", "transport.view"])).not.toContain("Hotel & vehicle picker");
  });

  it("a sales employee with no catalogue keys sees none of the catalogue items", () => {
    const sales = labels(["itineraries.create", "itineraries.view", "customers.view"]);
    expect(sales).not.toContain("Hotel properties");
    expect(sales).not.toContain("Vehicles");
    expect(sales).not.toContain("Hotel suppliers");
    expect(sales).not.toContain("Transport vendors");
    expect(sales).toContain("Hotel & vehicle picker");
  });
});
