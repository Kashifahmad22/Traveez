import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { dashboardCrm } from "@/test/crm-management-fixtures";
import { ownerDashboard } from "@/test/dashboard-fixtures";
import { API } from "@/test/msw/admin-handlers";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import type { DashboardSummary } from "@ghar/contracts";
import {
  DASHBOARD_EMPTY_MESSAGE,
  enquiryCreatedSinceLink,
  enquiryStageLink,
  followUpsDueLink,
} from "./dashboard-model";

registerMswLifecycle();

const SUMMARY = `${API}/dashboard/summary`;

function respondWith(body: DashboardSummary) {
  server.use(http.get(SUMMARY, () => HttpResponse.json(body)));
}

/** The dashboard region once the figures have loaded (the "Updated" line appears with them). */
async function dashboard() {
  renderApp("/");
  const region = await screen.findByRole("region", { name: "Dashboard" });
  await within(region).findByText(/^Updated/);
  return region;
}

describe("dashboard: CRM figures (CRM-6)", () => {
  it("links each enquiry figure to the list with the same filter", async () => {
    respondWith(ownerDashboard({ crm: dashboardCrm() }));
    const region = await dashboard();
    const enquiries = within(region).getByRole("region", { name: "Enquiries" });
    expect(within(enquiries).getByRole("link", { name: "7" })).toHaveAttribute(
      "href",
      "/sales/enquiries?stage=lead",
    );
    expect(within(enquiries).getByRole("link", { name: "4" })).toHaveAttribute(
      "href",
      "/sales/enquiries?stage=active",
    );
    expect(within(enquiries).getByRole("link", { name: "9" })).toHaveAttribute(
      "href",
      "/sales/enquiries?createdFrom=2026-12-01",
    );
    expect(within(enquiries).getByText("Scope: All employees")).toBeInTheDocument();
  });

  it("links the follow-up figures to the matching due filter", async () => {
    respondWith(ownerDashboard({ crm: dashboardCrm() }));
    const region = await dashboard();
    const followUps = within(region).getByRole("region", { name: "My follow-ups" });
    expect(within(followUps).getByRole("link", { name: "3" })).toHaveAttribute(
      "href",
      "/sales/follow-ups?due=today",
    );
    expect(within(followUps).getByRole("link", { name: "1" })).toHaveAttribute(
      "href",
      "/sales/follow-ups?due=overdue",
    );
  });

  it("does not render the enquiries card when the API omits it", async () => {
    respondWith(ownerDashboard({ crm: { followUps: { dueToday: 0, overdue: 0 } } }));
    const region = await dashboard();
    expect(within(region).getByRole("region", { name: "My follow-ups" })).toBeInTheDocument();
    expect(within(region).queryByRole("region", { name: "Enquiries" })).toBeNull();
    expect(within(region).queryByText("Leads")).toBeNull();
  });

  it("does not render the follow-ups card when the API omits it", async () => {
    respondWith(ownerDashboard({ crm: { enquiries: dashboardCrm().enquiries } }));
    const region = await dashboard();
    expect(within(region).getByRole("region", { name: "Enquiries" })).toBeInTheDocument();
    expect(within(region).queryByRole("region", { name: "My follow-ups" })).toBeNull();
  });

  it("shows no CRM headings at all when the crm section is absent", async () => {
    respondWith(ownerDashboard());
    const region = await dashboard();
    expect(within(region).queryByRole("region", { name: "Enquiries" })).toBeNull();
    expect(within(region).queryByRole("region", { name: "My follow-ups" })).toBeNull();
  });

  it("does not zero-fill a figure the API did not send", async () => {
    respondWith(
      ownerDashboard({
        crm: {
          enquiries: {
            scope: "own",
            leads: 2,
            active: 0,
            createdThisMonth: 1,
            monthStart: "2026-12-01",
          },
        },
      }),
    );
    const region = await dashboard();
    const enquiries = within(region).getByRole("region", { name: "Enquiries" });
    expect(within(enquiries).getByRole("link", { name: "0" })).toBeInTheDocument();
    expect(within(region).queryByRole("region", { name: "My follow-ups" })).toBeNull();
  });

  it("shows the dashboard's single empty state when no section is present", async () => {
    respondWith({ generatedAt: "2026-12-06T08:00:00.000Z" });
    renderApp("/");
    expect(await screen.findByText(DASHBOARD_EMPTY_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Enquiries" })).toBeNull();
  });
});

describe("dashboard CRM link builders", () => {
  it("builds the enquiry and follow-up links", () => {
    expect(enquiryStageLink("lead")).toBe("/sales/enquiries?stage=lead");
    expect(enquiryStageLink("active")).toBe("/sales/enquiries?stage=active");
    expect(enquiryCreatedSinceLink("2026-12-01")).toBe("/sales/enquiries?createdFrom=2026-12-01");
    expect(followUpsDueLink("today")).toBe("/sales/follow-ups?due=today");
    expect(followUpsDueLink("overdue")).toBe("/sales/follow-ups?due=overdue");
  });
});
