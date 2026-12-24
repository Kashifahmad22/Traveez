import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { okResponseSchema } from "@ghar/contracts";
import { apiClient } from "@/lib/api/instance";
import { makeGrantedUser, makeUser } from "@/test/fixtures";
import { recordedRequests } from "@/test/msw/handlers";
import { server, registerMswLifecycle } from "@/test/msw/server";
import { problem } from "@/test/msw/problems";
import { renderApp } from "@/test/render-app";

registerMswLifecycle();

const API = "/api/v1";
const FORBIDDEN = "You do not have permission for this action.";
const NOT_FOUND = "Not found or no access.";

function me(handler: () => Response | ReturnType<typeof HttpResponse.json>) {
  server.use(http.get(`${API}/me`, handler));
}

function meUnauthenticated() {
  me(() => problem(401, "UNAUTHENTICATED"));
}

function navOf() {
  return screen.queryByRole("navigation", { name: "Main" });
}

describe("route guards", () => {
  it("a signed-out user typing a protected URL is sent to /login", async () => {
    meUnauthenticated();
    const { router } = renderApp("/sales/enquiries");
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");
  });

  it("an authenticated user opening /login is sent to /", async () => {
    const { router } = renderApp("/login");
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(await screen.findByRole("heading", { name: "Welcome, Asha Verma" })).toBeInTheDocument();
  });

  it("a pending TOTP user is kept on the verification page and never sees the shell", async () => {
    meUnauthenticated();
    server.use(
      http.post(`${API}/auth/login`, () => HttpResponse.json({ status: "TOTP_REQUIRED" })),
    );
    const { router } = renderApp("/login");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Email"), "owner@example.test");
    await user.type(screen.getByLabelText("Password"), "correct horse battery staple");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByRole("heading", { name: "Enter your authenticator code" });

    for (const path of ["/", "/sales/enquiries"]) {
      await act(async () => {
        await router.navigate(path);
      });
      await waitFor(() => expect(router.state.location.pathname).toBe("/login/verify"));
      expect(
        screen.getByRole("heading", { name: "Enter your authenticator code" }),
      ).toBeInTheDocument();
      expect(navOf()).toBeNull();
    }
  });

  it("a half-finished sign-in found on boot is discarded with the interrupted notice", async () => {
    me(() => problem(401, "TOTP_REQUIRED"));
    renderApp("/");
    expect(
      await screen.findByText("Your sign-in was interrupted. Please sign in again."),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        recordedRequests.some((r) => r.method === "POST" && r.url.endsWith("/auth/logout")),
      ).toBe(true),
    );
  });

  it("an unhandled 401 on a later request returns to login with the expired notice", async () => {
    renderApp("/");
    await screen.findByRole("heading", { name: "Welcome, Asha Verma" });
    server.use(http.get(`${API}/departments`, () => problem(401, "SESSION_EXPIRED")));
    await act(async () => {
      await apiClient.get("/departments", okResponseSchema).catch(() => undefined);
    });
    expect(
      await screen.findByText("Your session has ended. Please sign in again."),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeInTheDocument();
  });

  it("a network failure on boot shows the error state with Retry, not the login page", async () => {
    me(() => new Response(null, { status: 503 }));
    renderApp("/");
    // Server failures are retried twice by the query client (about 3 seconds in total).
    expect(
      await screen.findByRole("button", { name: "Retry" }, { timeout: 6000 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Sign in" })).toBeNull();
  });
});

describe("navigation", () => {
  it("the owner sees every group", async () => {
    renderApp("/");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const groupHeadings = Array.from(nav.querySelectorAll("h2")).map((h) => h.textContent);
    expect(groupHeadings).toEqual([
      "Sales",
      "Trips",
      "Catalog",
      "Finance",
      "Reports",
      "Team",
      "Settings",
    ]);
  });

  it("a user with only customers.view sees Customers and no other group", async () => {
    me(() => HttpResponse.json(makeGrantedUser(["customers.view"])));
    renderApp("/");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const groupHeadings = Array.from(nav.querySelectorAll("h2")).map((h) => h.textContent);
    expect(groupHeadings).toEqual(["Sales"]);
    expect(screen.getByRole("link", { name: "Customers" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Enquiries" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Finance" })).toBeNull();
  });

  it("the Reports item needs the sensitive financial-reports key as well", async () => {
    me(() => HttpResponse.json(makeGrantedUser(["reports.view"])));
    const first = renderApp("/");
    await screen.findByRole("heading", { name: "Welcome, Ravi Kumar" });
    expect(screen.queryByRole("link", { name: "Reports" })).toBeNull();
    first.unmount();

    me(() =>
      HttpResponse.json(
        makeGrantedUser(["reports.view"], { sensitive: ["sensitive.financial_reports"] }),
      ),
    );
    renderApp("/");
    expect(await screen.findByRole("link", { name: "Reports" })).toBeInTheDocument();
  });

  it("a user with no grants sees the no-access message and an empty navigation", async () => {
    me(() => HttpResponse.json(makeUser({ isOwner: false, permissions: [], sensitive: [] })));
    renderApp("/");
    expect(
      await screen.findByText("You don't have access to any areas yet. Ask your administrator."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Sales" })).toBeNull();
  });

  it("typing a gated URL without permission shows the exact 403 text", async () => {
    me(() => HttpResponse.json(makeGrantedUser(["customers.view"])));
    renderApp("/finance");
    expect(await screen.findByText(FORBIDDEN)).toBeInTheDocument();
  });

  it("an unknown path inside the shell shows the exact 404 text", async () => {
    renderApp("/no/such/page");
    expect(await screen.findByText(NOT_FOUND)).toBeInTheDocument();
  });

  it("a gated screen renders for a user who holds the key", async () => {
    me(() => HttpResponse.json(makeGrantedUser(["enquiries.view"])));
    server.use(
      http.get(`${API}/enquiries`, () =>
        HttpResponse.json({ items: [], page: 1, pageSize: 25, total: 0 }),
      ),
    );
    renderApp("/sales/enquiries");
    expect(await screen.findByRole("heading", { level: 1, name: "Enquiries" })).toBeInTheDocument();
    expect(await screen.findByText("No enquiries yet.")).toBeInTheDocument();
  });
});
