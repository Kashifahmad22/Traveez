/**
 * ENG-3-BE pure helpers of itinerary templates (D-089): the action offers, the creator-or-scope-all
 * rule, the stored day plan (parsed, never trusted) and its references, and the 422 rule error.
 * The database behaviour is covered by test/db/eng3-itinerary-templates.db.spec.ts.
 */
import { describe, expect, it } from "vitest";
import { type Principal } from "../src/access/access-core";
import { BusinessRuleException, PermissionDeniedException } from "../src/access/exceptions";
import {
  assertCanChangeTemplate,
  canChangeTemplate,
} from "../src/itinerary-templates/itinerary-template-access";
import {
  planRefs,
  storedPlan,
  templateRule,
} from "../src/itinerary-templates/itinerary-template-plan";
import { templateActions } from "../src/itinerary-templates/itinerary-template-views";

const HOTEL = "0193a9f2-6c1e-7b3a-9f00-0000000000a1";
const CAR = "0193a9f2-6c1e-7b3a-9f00-0000000000b1";

/** A principal holding the given grants (scope per key). */
function who(
  employeeId: string,
  grants: Record<string, "own" | "assigned" | "department" | "all"> = {},
  isOwner = false,
): Principal {
  return {
    userId: `user-${employeeId}`,
    employeeId,
    organizationId: "org-1",
    isOwner,
    departmentIds: [],
    grants: new Map(Object.entries(grants)) as Principal["grants"],
    sensitive: new Set(),
    maxDiscountBps: 0,
    permissionsVersion: 1,
  };
}

describe("template action offers", () => {
  it("an active template offers edit and archive, each only when the caller may do it", () => {
    expect(templateActions(false, { edit: true, remove: true })).toEqual(["edit", "archive"]);
    expect(templateActions(false, { edit: true, remove: false })).toEqual(["edit"]);
    expect(templateActions(false, { edit: false, remove: true })).toEqual(["archive"]);
    expect(templateActions(false, { edit: false, remove: false })).toEqual([]);
  });

  it("an archived template offers restore only, and only to a caller who may archive", () => {
    expect(templateActions(true, { edit: true, remove: true })).toEqual(["restore"]);
    expect(templateActions(true, { edit: true, remove: false })).toEqual([]);
  });
});

describe("creator or scope all", () => {
  const row = { createdById: "emp-creator" };

  it("the creator may change their template with either key", () => {
    const creator = who("emp-creator", { "itineraries.edit": "own", "itineraries.delete": "own" });
    expect(canChangeTemplate(creator, "itineraries.edit", row)).toBe(true);
    expect(canChangeTemplate(creator, "itineraries.delete", row)).toBe(true);
    expect(() => assertCanChangeTemplate(creator, "itineraries.edit", row)).not.toThrow();
  });

  it("a non-creator needs the key at scope all; own, assigned and department are not enough", () => {
    for (const scope of ["own", "assigned", "department"] as const) {
      const p = who("emp-other", { "itineraries.edit": scope });
      expect(canChangeTemplate(p, "itineraries.edit", row)).toBe(false);
      expect(() => assertCanChangeTemplate(p, "itineraries.edit", row)).toThrow(
        PermissionDeniedException,
      );
    }
    const all = who("emp-other", { "itineraries.edit": "all" });
    expect(canChangeTemplate(all, "itineraries.edit", row)).toBe(true);
  });

  it("the 403 names the key that was refused", () => {
    const p = who("emp-other", { "itineraries.delete": "own" });
    try {
      assertCanChangeTemplate(p, "itineraries.delete", row);
      throw new Error("expected a refusal");
    } catch (e) {
      expect(e).toBeInstanceOf(PermissionDeniedException);
      expect((e as PermissionDeniedException).requiredPermission).toBe("itineraries.delete");
    }
  });

  it("the owner may change any template", () => {
    expect(canChangeTemplate(who("emp-owner", {}, true), "itineraries.delete", row)).toBe(true);
  });
});

describe("stored day plan", () => {
  const stored = [
    {
      title: "Arrival",
      description: null,
      overnightCity: "Jaipur",
      items: [
        {
          kind: "VEHICLE",
          hotelId: null,
          vehicleId: CAR,
          nights: null,
          rooms: null,
          mealPlan: null,
          roomDescription: null,
          title: null,
          description: "Pickup",
        },
        {
          kind: "HOTEL_STAY",
          hotelId: HOTEL,
          vehicleId: null,
          nights: 2,
          rooms: 1,
          mealPlan: "CP",
          roomDescription: "Deluxe",
          title: null,
          description: null,
        },
      ],
    },
  ];

  it("parses the stored JSON into the itinerary plan shape and lists its references", () => {
    const plan = storedPlan(stored);
    expect(plan[0]?.items.map((i) => i.kind)).toEqual(["VEHICLE", "HOTEL_STAY"]);
    expect(planRefs(plan)).toEqual({ hotelIds: [HOTEL], vehicleIds: [CAR] });
  });

  it("refuses a malformed stored value rather than trusting it", () => {
    expect(() => storedPlan({ not: "an array" })).toThrow();
    expect(() => storedPlan([{ title: "x", description: null, overnightCity: null }])).toThrow();
    expect(() =>
      storedPlan([
        { title: "x", description: null, overnightCity: null, items: [{ kind: "CRUISE" }] },
      ]),
    ).toThrow();
  });

  it("an empty plan has no references", () => {
    expect(planRefs(storedPlan([]))).toEqual({ hotelIds: [], vehicleIds: [] });
  });
});

describe("rule errors", () => {
  it("a 422 carries one field error with the contract code and an empty path", () => {
    const e = templateRule("duplicate_name", "A template with this name already exists");
    expect(e).toBeInstanceOf(BusinessRuleException);
    expect(e.getStatus()).toBe(422);
    expect(e.fieldErrors).toEqual([
      { path: "", code: "duplicate_name", message: "A template with this name already exists" },
    ]);
  });
});
