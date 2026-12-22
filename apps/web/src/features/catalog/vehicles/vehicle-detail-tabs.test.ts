import { describe, expect, it } from "vitest";
import { makeGrantedUser, makeUser } from "@/test/fixtures";
import { resolveVehicleTab, visibleVehicleTabs } from "./vehicle-detail-tabs";

describe("visibleVehicleTabs", () => {
  it("shows Details and Availability, and no Rates, without sensitive.transport_costs", () => {
    expect(visibleVehicleTabs(makeGrantedUser(["transport.view", "transport.edit"]))).toEqual([
      "details",
      "availability",
    ]);
  });

  it("ignores other sensitive keys: only transport_costs unlocks Rates", () => {
    expect(
      visibleVehicleTabs(
        makeGrantedUser(["transport.view"], { sensitive: ["sensitive.hotel_rates"] as never }),
      ),
    ).toEqual(["details", "availability"]);
  });

  it("adds Rates for a holder of sensitive.transport_costs", () => {
    expect(
      visibleVehicleTabs(
        makeGrantedUser(["transport.view"], { sensitive: ["sensitive.transport_costs"] as never }),
      ),
    ).toEqual(["details", "availability", "rates"]);
  });

  it("gives the owner every tab", () => {
    expect(visibleVehicleTabs(makeUser({ isOwner: true }))).toEqual([
      "details",
      "availability",
      "rates",
    ]);
  });
});

describe("resolveVehicleTab", () => {
  it("opens a tab named in the URL only when it is visible", () => {
    expect(resolveVehicleTab("availability", ["details", "availability"])).toBe("availability");
    expect(resolveVehicleTab("rates", ["details", "availability"])).toBe("details");
    expect(resolveVehicleTab(null, ["details", "availability", "rates"])).toBe("details");
  });
});
