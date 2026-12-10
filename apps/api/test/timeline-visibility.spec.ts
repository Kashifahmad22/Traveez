/**
 * CRM-2-BE: the SQL filter lists are derived from the shared rule (canSeeTimelineEvent), so the
 * query can never admit what the policy refuses: COST never, FINANCIAL only with
 * sensitive.customer_payments (or the owner), nothing without customers.view.
 */
import type { PermissionKey, Scope, SensitivePermission } from "@ghar/contracts";
import { describe, expect, it } from "vitest";
import type { Principal } from "../src/access/access-core";
import { WRITABLE_EVENT_TYPES } from "../src/activity/activity-writer";
import { sqlVisibility, timelineViewerOf } from "../src/activity/timeline.service";

function principal(over: Partial<Principal> = {}): Principal {
  return {
    userId: "u",
    employeeId: "e",
    organizationId: "o",
    isOwner: false,
    departmentIds: [],
    grants: new Map<PermissionKey, Scope>([["customers.view", "own"]]),
    sensitive: new Set<SensitivePermission>(),
    maxDiscountBps: 0,
    permissionsVersion: 1,
    ...over,
  };
}
const all = [...WRITABLE_EVENT_TYPES].sort();

describe("timeline SQL visibility lists", () => {
  it("customers.view alone: customers-module types only, NORMAL only", () => {
    const v = sqlVisibility(timelineViewerOf(principal()));
    // crm-module types (interactions, notes) need crm.view; enquiry types need enquiries.view;
    // task types need followups.view.
    expect([...v.types].sort()).toEqual(
      all.filter(
        (t) =>
          !t.startsWith("note.") &&
          !t.startsWith("enquiry.") &&
          !t.startsWith("task.") &&
          t !== "interaction.logged",
      ),
    );
    expect(v.sensitivities).toEqual(["NORMAL"]);
  });

  it("with sensitive.customer_payments: NORMAL and FINANCIAL, never COST", () => {
    const v = sqlVisibility(
      timelineViewerOf(principal({ sensitive: new Set(["sensitive.customer_payments"]) })),
    );
    expect(v.sensitivities).toEqual(["NORMAL", "FINANCIAL"]);
  });

  it("the owner: NORMAL and FINANCIAL, never COST", () => {
    const v = sqlVisibility(timelineViewerOf(principal({ isOwner: true, grants: new Map() })));
    expect([...v.types].sort()).toEqual(all);
    expect(v.sensitivities).toEqual(["NORMAL", "FINANCIAL"]);
  });

  it("other sensitive keys do not unlock FINANCIAL", () => {
    const v = sqlVisibility(
      timelineViewerOf(
        principal({
          sensitive: new Set<SensitivePermission>([
            "sensitive.supplier_payments",
            "sensitive.hotel_rates",
          ]),
        }),
      ),
    );
    expect(v.sensitivities).toEqual(["NORMAL"]);
  });

  it("without customers.view nothing is admitted", () => {
    const v = sqlVisibility(timelineViewerOf(principal({ grants: new Map() })));
    expect(v.types).toEqual([]);
  });
});
