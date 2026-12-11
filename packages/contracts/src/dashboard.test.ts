import { describe, expect, it } from "vitest";
import {
  DASHBOARD_ACTIVITY_LIMIT,
  dashboardActivityItemSchema,
  dashboardSummarySchema,
  type DashboardSummary,
} from "./dashboard.js";

const AT = "2026-12-06T10:00:00.000Z";

function activity(n: number) {
  return {
    id: `0193a9f2-6c1e-7b3a-9f00-${String(n).padStart(12, "0")}`,
    at: AT,
    action: "PERMISSIONS_CHANGED",
    category: "permissions",
    module: "employees",
    actorName: "Asha Verma",
    entityType: "Employee",
    entityId: "0193a9f2-6c1e-7b3a-9f00-0000000000b1",
  };
}

const team = {
  scope: "all",
  headcount: { total: 12, active: 9, invited: 2, suspended: 0, deactivated: 1 },
  invitations: { pending: 1, expired: 1 },
};

/** Owner: every section. */
const owner = { generatedAt: AT, team, recentActivity: { items: [activity(1), activity(2)] } };
/** Department-scoped admin (employees.view at department): team only, no audit activity. */
const scopedAdmin = {
  generatedAt: AT,
  team: {
    scope: "department",
    headcount: { total: 3, active: 2, invited: 1, suspended: 0, deactivated: 0 },
    invitations: { pending: 0, expired: 1 },
  },
};
/** dashboard.view without employees.view: nothing to show yet in v1. */
const dashboardOnly = { generatedAt: AT };

function parse(value: unknown) {
  return dashboardSummarySchema.safeParse(value);
}

describe("dashboard summary contract", () => {
  it("accepts the owner, scoped-admin and dashboard-only shapes", () => {
    for (const value of [owner, scopedAdmin, dashboardOnly]) {
      expect(parse(value).success).toBe(true);
    }
    const parsed: DashboardSummary = dashboardSummarySchema.parse(scopedAdmin);
    expect(parsed.recentActivity).toBeUndefined();
    expect(parsed.team?.scope).toBe("department");
  });

  it("accepts an empty organisation and an empty activity feed", () => {
    expect(
      parse({
        generatedAt: AT,
        team: {
          scope: "all",
          headcount: { total: 0, active: 0, invited: 0, suspended: 0, deactivated: 0 },
          invitations: { pending: 0, expired: 0 },
        },
        recentActivity: { items: [] },
      }).success,
    ).toBe(true);
  });

  it("rejects null sections: a hidden section is absent, never null (D-026)", () => {
    expect(parse({ ...scopedAdmin, recentActivity: null }).success).toBe(false);
    expect(parse({ ...dashboardOnly, team: null }).success).toBe(false);
  });

  it("requires integer counts: no strings, floats or negatives", () => {
    const withHeadcount = (headcount: unknown) => ({ ...owner, team: { ...team, headcount } });
    expect(parse(withHeadcount({ ...team.headcount, total: "12" })).success).toBe(false);
    expect(
      parse(withHeadcount({ total: 12.5, active: 9.5, invited: 2, suspended: 0, deactivated: 1 }))
        .success,
    ).toBe(false);
    expect(
      parse(withHeadcount({ total: -1, active: -1, invited: 0, suspended: 0, deactivated: 0 }))
        .success,
    ).toBe(false);
  });

  it("rejects inconsistent figures", () => {
    expect(
      parse({ ...owner, team: { ...team, headcount: { ...team.headcount, total: 99 } } }).success,
    ).toBe(false);
    expect(
      parse({ ...owner, team: { ...team, invitations: { pending: 2, expired: 1 } } }).success,
    ).toBe(false);
  });

  it("rejects extra or sensitive fields anywhere (strict objects)", () => {
    expect(parse({ ...owner, revenuePaise: "100" }).success).toBe(false);
    expect(
      parse({ ...owner, team: { ...team, employees: [{ email: "x@example.com" }] } }).success,
    ).toBe(false);
    expect(
      parse({ ...owner, team: { ...team, headcount: { ...team.headcount, salaryPaise: "1" } } })
        .success,
    ).toBe(false);
  });

  it("activity items carry only the allowed audit fields: no before/after, reason or requestId", () => {
    expect(dashboardActivityItemSchema.safeParse(activity(1)).success).toBe(true);
    for (const extra of [
      { before: { grants: [] } },
      { after: { grants: [] } },
      { reason: "Promoted" },
      { requestId: "req-1" },
    ]) {
      expect(dashboardActivityItemSchema.safeParse({ ...activity(1), ...extra }).success).toBe(
        false,
      );
    }
    // Every allowed field is required (null where the audit log allows it, e.g. a system actor).
    for (const key of Object.keys(activity(1))) {
      const rest = Object.fromEntries(Object.entries(activity(1)).filter(([k]) => k !== key));
      expect(dashboardActivityItemSchema.safeParse(rest).success).toBe(false);
    }
    expect(
      dashboardActivityItemSchema.safeParse({ ...activity(1), actorName: null, module: null })
        .success,
    ).toBe(true);
    expect(Object.keys(dashboardActivityItemSchema.shape).sort()).toEqual(
      ["action", "actorName", "at", "category", "entityId", "entityType", "id", "module"].sort(),
    );
  });

  it("caps recent activity at the documented limit", () => {
    const items = Array.from({ length: DASHBOARD_ACTIVITY_LIMIT + 1 }, (_, i) => activity(i + 1));
    expect(parse({ ...owner, recentActivity: { items } }).success).toBe(false);
    expect(
      parse({ ...owner, recentActivity: { items: items.slice(0, DASHBOARD_ACTIVITY_LIMIT) } })
        .success,
    ).toBe(true);
  });

  it("rejects an unknown scope or a missing timestamp", () => {
    expect(parse({ ...owner, team: { ...team, scope: "everything" } }).success).toBe(false);
    expect(parse({ team }).success).toBe(false);
  });
});

describe("dashboard CRM section (CRM-6, D-083)", () => {
  const crm = {
    enquiries: { scope: "own", leads: 4, active: 2, createdThisMonth: 3, monthStart: "2026-12-01" },
    followUps: { dueToday: 1, overdue: 2 },
  };

  it("accepts both sub-sections, or either alone", () => {
    expect(parse({ generatedAt: AT, crm }).success).toBe(true);
    expect(parse({ generatedAt: AT, crm: { followUps: crm.followUps } }).success).toBe(true);
    expect(parse({ generatedAt: AT, crm: { enquiries: crm.enquiries } }).success).toBe(true);
  });

  it("is absent, never empty, when the caller may see neither", () => {
    expect(parse({ generatedAt: AT, crm: {} }).success).toBe(false);
    expect(parse({ generatedAt: AT, crm: null }).success).toBe(false);
  });

  it("counts are non-negative integers and the month starts on day 1", () => {
    expect(
      parse({ generatedAt: AT, crm: { followUps: { dueToday: -1, overdue: 0 } } }).success,
    ).toBe(false);
    expect(
      parse({
        generatedAt: AT,
        crm: { enquiries: { ...crm.enquiries, monthStart: "2026-12-02" } },
      }).success,
    ).toBe(false);
  });

  it("has no on-hold figure (enquiries have no ON_HOLD status) and no money", () => {
    expect(
      parse({ generatedAt: AT, crm: { enquiries: { ...crm.enquiries, onHold: 1 } } }).success,
    ).toBe(false);
    expect(
      parse({ generatedAt: AT, crm: { enquiries: { ...crm.enquiries, budgetPaise: "1" } } })
        .success,
    ).toBe(false);
  });
});
