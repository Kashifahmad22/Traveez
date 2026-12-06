import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { MODULE_LABELS } from "@/features/admin/access/access-model";
import { CATEGORY_LABELS } from "@/features/admin/audit/audit-model";
import { FORBIDDEN_MESSAGE } from "@/components/states/forbidden-state";
import {
  activityItem,
  departmentDashboard,
  emptyDashboard,
  ownerDashboard,
} from "@/test/dashboard-fixtures";
import { makeGrantedUser, makeUser } from "@/test/fixtures";
import { API } from "@/test/msw/admin-handlers";
import { problem } from "@/test/msw/problems";
import { recordedRequests, resetRecordedRequests } from "@/test/msw/handlers";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { DASHBOARD_EMPTY_MESSAGE } from "./dashboard-model";

registerMswLifecycle();

const SUMMARY_PATH = "/dashboard/summary";
const SLOW_RETRY_TIMEOUT = 15_000;

function respondWith(body: object, status = 200) {
  server.use(http.get(`${API}${SUMMARY_PATH}`, () => HttpResponse.json(body, { status })));
}

function summaryRequests() {
  return recordedRequests.filter((request) => request.url.endsWith(SUMMARY_PATH));
}

/** The figure next to a term inside the dashboard, e.g. figure("Active") → "9". */
function figure(label: string): string | null {
  const term = screen.getByText(label, { selector: "dt" });
  return term.nextElementSibling?.textContent ?? null;
}

describe("dashboard area", () => {
  it("owner: shows team and activity with the exact API figures and contract fields only", async () => {
    respondWith(ownerDashboard());
    renderApp("/");

    const dashboard = await screen.findByRole("region", { name: "Dashboard" });
    expect(await within(dashboard).findByText(/^Updated/)).toBeInTheDocument();

    const team = within(dashboard).getByRole("region", { name: "Team" });
    expect(within(team).getByText("Scope: All employees")).toBeInTheDocument();
    expect(figure("Total employees")).toBe("12");
    expect(figure("Active")).toBe("9");
    expect(figure("Invited")).toBe("2");
    expect(figure("Suspended")).toBe("0");
    expect(figure("Deactivated")).toBe("1");
    expect(figure("Pending invitations")).toBe("1");
    expect(figure("Expired invitations")).toBe("1");

    const activity = within(dashboard).getByRole("region", { name: "Recent activity" });
    expect(within(activity).getByText("Permissions changed")).toBeInTheDocument();
    expect(within(activity).getByText(CATEGORY_LABELS.permissions)).toBeInTheDocument();
    expect(within(activity).getByText(MODULE_LABELS.employees)).toBeInTheDocument();
    expect(within(activity).getByText("Asha Verma")).toBeInTheDocument();
    expect(within(activity).getByText("Employee")).toBeInTheDocument();
    expect(within(activity).getByRole("link", { name: "View audit log" })).toHaveAttribute(
      "href",
      "/team/audit",
    );

    // Null actor and null module: "System" and an em dash, never a guessed name.
    expect(within(activity).getByText("System")).toBeInTheDocument();
    expect(within(activity).getByText("Logout")).toBeInTheDocument();

    // Only contract fields: the entity id and any change or reason text are never rendered.
    expect(document.body.innerHTML).not.toContain(
      ownerDashboard().recentActivity?.items[0]?.entityId ?? "",
    );

    // Home keeps its own profile and areas.
    expect(screen.getByRole("heading", { name: "Welcome, Asha Verma" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Your areas" })).toBeInTheDocument();
  });

  it("department-scoped admin: team with the department label and no activity at all", async () => {
    respondWith(departmentDashboard());
    renderApp("/");

    const team = await screen.findByRole("region", { name: "Team" });
    expect(within(team).getByText("Scope: Your department")).toBeInTheDocument();
    expect(figure("Total employees")).toBe("3");
    expect(screen.queryByRole("heading", { name: "Recent activity" })).not.toBeInTheDocument();
    expect(screen.queryByText("Recent activity")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "View audit log" })).not.toBeInTheDocument();
    expect(screen.queryByText(DASHBOARD_EMPTY_MESSAGE)).not.toBeInTheDocument();
  });

  it("dashboard-only: one empty-state message, no section headings and no figures", async () => {
    respondWith(emptyDashboard());
    renderApp("/");

    await screen.findByText(DASHBOARD_EMPTY_MESSAGE);
    const dashboard = screen.getByRole("region", { name: "Dashboard" });
    const message = within(dashboard).getByText(DASHBOARD_EMPTY_MESSAGE);
    expect(message).toHaveAttribute("role", "status");
    expect(within(dashboard).queryByText(/^Updated/)).not.toBeInTheDocument();
    expect(within(dashboard).queryByRole("heading", { name: "Team" })).not.toBeInTheDocument();
    expect(
      within(dashboard).queryByRole("heading", { name: "Recent activity" }),
    ).not.toBeInTheDocument();
    expect(within(dashboard).queryByRole("link")).not.toBeInTheDocument();
    expect(within(dashboard).queryAllByRole("definition")).toHaveLength(0);
    expect(within(dashboard).queryAllByRole("list")).toHaveLength(0);
    expect(within(dashboard).queryByText(/\d+/, { selector: "dd, li" })).not.toBeInTheDocument();
  });

  it("user without dashboard.view: no request to the summary and no dashboard area", async () => {
    server.use(http.get(`${API}/me`, () => HttpResponse.json(makeGrantedUser(["employees.view"]))));
    resetRecordedRequests();
    renderApp("/");

    expect(await screen.findByRole("heading", { name: "Welcome, Ravi Kumar" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Dashboard" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Team" })).not.toBeInTheDocument();
    expect(summaryRequests()).toHaveLength(0);
  });

  it("zero counts from the API are shown as 0, and an empty activity list says so", async () => {
    respondWith({
      generatedAt: "2026-12-06T08:00:00.000Z",
      team: {
        scope: "all",
        headcount: { total: 0, active: 0, invited: 0, suspended: 0, deactivated: 0 },
        invitations: { pending: 0, expired: 0 },
      },
      recentActivity: { items: [] },
    });
    renderApp("/");

    const team = await screen.findByRole("region", { name: "Team" });
    expect(within(team).getByText("Total employees").nextElementSibling).toHaveTextContent("0");
    expect(figure("Pending invitations")).toBe("0");
    expect(figure("Expired invitations")).toBe("0");
    expect(screen.getByText("No recent activity")).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Dashboard" })).queryByRole("list"),
    ).toBeNull();
  });

  it("shows only the sections the response contains, whatever the user's role", async () => {
    respondWith({
      generatedAt: "2026-12-06T08:00:00.000Z",
      recentActivity: { items: [activityItem({ actorName: "Dev Mehta" })] },
    });
    renderApp("/");

    expect(await screen.findByRole("region", { name: "Recent activity" })).toBeInTheDocument();
    expect(screen.getByText("Dev Mehta")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Team" })).not.toBeInTheDocument();
    expect(screen.queryByText("Total employees")).not.toBeInTheDocument();
  });

  it(
    "server error: error view with retry, and retry loads the figures",
    async () => {
      let failing = true;
      server.use(
        http.get(`${API}${SUMMARY_PATH}`, () =>
          failing ? problem(500, "INTERNAL") : HttpResponse.json(ownerDashboard()),
        ),
      );
      const { default: userEvent } = await import("@testing-library/user-event");
      const user = userEvent.setup();
      renderApp("/");

      const alert = await screen.findByRole("alert", undefined, { timeout: SLOW_RETRY_TIMEOUT });
      expect(
        within(alert).getByRole("heading", { name: /Something went wrong/ }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "Team" })).not.toBeInTheDocument();

      failing = false;
      await user.click(within(alert).getByRole("button", { name: "Retry" }));
      expect(await screen.findByRole("region", { name: "Team" })).toBeInTheDocument();
      expect(figure("Total employees")).toBe("12");
    },
    SLOW_RETRY_TIMEOUT,
  );

  it("403 from the endpoint: the standard forbidden view, no figures", async () => {
    server.use(http.get(`${API}${SUMMARY_PATH}`, () => problem(403, "FORBIDDEN")));
    renderApp("/");

    expect(await screen.findByText(FORBIDDEN_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Team" })).not.toBeInTheDocument();
  });

  it(
    "schema-invalid response (extra field) is an error and nothing is rendered from it",
    async () => {
      respondWith({ ...ownerDashboard(), revenuePaise: "100" });
      renderApp("/");

      expect(
        await screen.findByRole("alert", undefined, { timeout: SLOW_RETRY_TIMEOUT }),
      ).toBeInTheDocument();
      expect(screen.queryByText("Total employees")).not.toBeInTheDocument();
      expect(screen.queryByText("Permissions changed")).not.toBeInTheDocument();
      expect(screen.queryByText("Updated")).not.toBeInTheDocument();
    },
    SLOW_RETRY_TIMEOUT,
  );

  it(
    "schema-invalid response (inconsistent totals) is an error",
    async () => {
      const owner = ownerDashboard();
      respondWith({
        ...owner,
        team: { ...owner.team, headcount: { ...owner.team?.headcount, total: 99 } },
      });
      renderApp("/");

      expect(
        await screen.findByRole("alert", undefined, { timeout: SLOW_RETRY_TIMEOUT }),
      ).toBeInTheDocument();
      expect(screen.queryByText("Total employees")).not.toBeInTheDocument();
    },
    SLOW_RETRY_TIMEOUT,
  );

  it("the default owner (no sections in the default backend) sees the single empty state", async () => {
    server.use(http.get(`${API}/me`, () => HttpResponse.json(makeUser())));
    renderApp("/");
    expect(await screen.findByText(DASHBOARD_EMPTY_MESSAGE)).toBeInTheDocument();
  });
});
