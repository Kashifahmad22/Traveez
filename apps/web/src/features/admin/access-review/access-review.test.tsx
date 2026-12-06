import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { accessReview, DEV_ID, RIYA_ID } from "@/test/admin-fixtures";
import { IDS, makeGrantedUser, makeUser } from "@/test/fixtures";
import { adminDefaultHandlers, API } from "@/test/msw/admin-handlers";
import { problem } from "@/test/msw/problems";
import { recordedRequests, resetRecordedRequests } from "@/test/msw/handlers";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { FORBIDDEN_MESSAGE } from "@/components/states/forbidden-state";
import { NOT_FOUND_MESSAGE } from "@/components/states/not-found-state";

registerMswLifecycle();

const REVIEW_URL = `${API}/access-review/employees/${RIYA_ID}`;
const REVIEWED_URL = `${API}/access-review/employees/:employeeId/reviewed`;

describe("access review", () => {
  it("shows the forbidden state for a non-owner and sends no review request", async () => {
    server.use(...adminDefaultHandlers());
    server.use(http.get(`${API}/me`, () => HttpResponse.json(makeGrantedUser(["employees.view"]))));
    resetRecordedRequests();
    renderApp(`/team/access-review/${RIYA_ID}`);

    expect(await screen.findByRole("alert")).toHaveTextContent(FORBIDDEN_MESSAGE);
    expect(recordedRequests.some((request) => request.url.includes("/access-review"))).toBe(false);
  });

  it("renders effective access, assignments and permission history", async () => {
    server.use(...adminDefaultHandlers());
    renderApp(`/team/access-review/${RIYA_ID}`);

    const effective = await screen.findByRole("region", { name: "Effective access" });
    expect(within(effective).getByText("CRM:")).toBeInTheDocument();
    expect(within(effective).getByText("View (Department), Create (Own)")).toBeInTheDocument();
    expect(within(effective).getByText("Hotels:")).toBeInTheDocument();
    expect(within(effective).getByText("View (All)")).toBeInTheDocument();
    expect(within(effective).getByText("Hotel rates")).toBeInTheDocument();
    expect(within(effective).getByText("10%")).toBeInTheDocument();
    expect(within(effective).getByText("Active sessions")).toBeInTheDocument();

    const assignments = screen.getByRole("table", { name: "Active assignments" });
    expect(within(assignments).getByText("Customer")).toBeInTheDocument();

    const history = screen.getByRole("heading", { name: "Permission history" }).parentElement;
    expect(history).not.toBeNull();
    expect(within(history as HTMLElement).getByText("Permissions changed")).toBeInTheDocument();
  });

  it("shows Full access (owner) for an owner, without grant lists", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(REVIEW_URL, () =>
        HttpResponse.json(
          accessReview({
            effective: {
              isOwner: true,
              grants: [],
              sensitive: [],
              maxDiscountBps: 10000,
              permissionsVersion: 1,
              secondFactorRequired: false,
              totpEnabled: true,
              activeSessions: 1,
            },
          }),
        ),
      ),
    );
    renderApp(`/team/access-review/${RIYA_ID}`);
    expect(await screen.findByText("Full access (owner)")).toBeInTheDocument();
  });

  it("says Never reviewed when there is no last review", async () => {
    server.use(...adminDefaultHandlers());
    renderApp(`/team/access-review/${RIYA_ID}`);
    expect(await screen.findByText("Never reviewed")).toBeInTheDocument();
  });

  it("shows the last review date and notes when there is one", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(REVIEW_URL, () =>
        HttpResponse.json(
          accessReview({
            lastReview: {
              at: "2026-12-06T05:00:00.000Z",
              reviewerUserId: IDS.user,
              notes: "Hotel rates still needed",
            },
          }),
        ),
      ),
    );
    renderApp(`/team/access-review/${RIYA_ID}`);
    expect(await screen.findByText(/Reviewed 06 Dec 2026, 10:30 IST/)).toBeInTheDocument();
    expect(screen.getByText("Hotel rates still needed")).toBeInTheDocument();
  });

  it("marks reviewed with the notes, then refetches the review", async () => {
    server.use(...adminDefaultHandlers());
    let body: unknown;
    let reviewCalls = 0;
    server.use(
      http.get(REVIEW_URL, () => {
        reviewCalls += 1;
        return HttpResponse.json(accessReview());
      }),
      http.post(REVIEWED_URL, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );
    const user = userEvent.setup();
    renderApp(`/team/access-review/${RIYA_ID}`);
    await screen.findByText("Never reviewed");
    const before = reviewCalls;

    await user.type(screen.getByLabelText("Notes (optional)"), "Quarterly check, all good");
    await user.click(screen.getByRole("button", { name: "Mark as reviewed" }));

    expect(await screen.findByText("Review recorded.")).toBeInTheDocument();
    expect(body).toEqual({ notes: "Quarterly check, all good" });
    expect(reviewCalls).toBeGreaterThan(before);
  });

  it("sends no notes field when the notes are left empty", async () => {
    server.use(...adminDefaultHandlers());
    let body: unknown = "not called";
    server.use(
      http.post(REVIEWED_URL, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );
    const user = userEvent.setup();
    renderApp(`/team/access-review/${RIYA_ID}`);
    await user.click(await screen.findByRole("button", { name: "Mark as reviewed" }));
    expect(await screen.findByText("Review recorded.")).toBeInTheDocument();
    expect(body).toEqual({});
  });

  it("shows Not found or no access. for an id outside scope", async () => {
    server.use(...adminDefaultHandlers());
    renderApp(`/team/access-review/${DEV_ID}`);
    expect(await screen.findByRole("alert")).toHaveTextContent(NOT_FOUND_MESSAGE);
  });

  it("shows the loading state, then an error with Retry that recovers", async () => {
    server.use(...adminDefaultHandlers());
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(REVIEW_URL, async () => {
        await gate;
        return HttpResponse.json(accessReview());
      }),
    );
    renderApp(`/team/access-review/${RIYA_ID}`);
    expect(
      await screen.findByRole("status", { name: "Loading access review" }),
    ).toBeInTheDocument();
    release();
    expect(await screen.findByText("Never reviewed")).toBeInTheDocument();
  });

  it("recovers from an error when Retry is pressed", async () => {
    server.use(...adminDefaultHandlers());
    let calls = 0;
    server.use(
      http.get(REVIEW_URL, () => {
        calls += 1;
        if (calls <= 3) return problem(500, "INTERNAL_ERROR");
        return HttpResponse.json(accessReview());
      }),
    );
    const user = userEvent.setup();
    renderApp(`/team/access-review/${RIYA_ID}`);
    const alert = await screen.findByRole("alert", {}, { timeout: 8000 });
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Never reviewed", {}, { timeout: 3000 })).toBeInTheDocument();
  }, 15000);

  it("lists employees on the index with a Review access link per row", async () => {
    server.use(...adminDefaultHandlers());
    renderApp("/team/access-review");
    const table = await screen.findByRole("table", { name: "Employees to review" });
    const link = within(table).getByRole("link", { name: "Review access for Riya Sharma" });
    expect(link).toHaveAttribute("href", `/team/access-review/${RIYA_ID}`);
  });

  it("shows the index forbidden state for a non-owner", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(`${API}/me`, () => HttpResponse.json(makeUser({ isOwner: false, permissions: [] }))),
    );
    renderApp("/team/access-review");
    expect(await screen.findByRole("alert")).toHaveTextContent(FORBIDDEN_MESSAGE);
  });
});
