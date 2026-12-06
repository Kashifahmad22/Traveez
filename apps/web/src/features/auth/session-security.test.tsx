import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { makeUser, TEST_SECRET } from "@/test/fixtures";
import { recordedRequests } from "@/test/msw/handlers";
import { server, registerMswLifecycle } from "@/test/msw/server";
import { problem } from "@/test/msw/problems";
import { renderApp } from "@/test/render-app";

vi.mock("qrcode", () => ({ toDataURL: async () => "data:image/png;base64,QVNEUQ==" }));

registerMswLifecycle();

const API = "/api/v1";
const PASSWORD = "correct horse battery staple";

function storageDump(): string {
  return JSON.stringify({
    local: Object.fromEntries(Object.entries(window.localStorage)),
    session: Object.fromEntries(Object.entries(window.sessionStorage)),
  });
}

describe("session security", () => {
  it("login, second factor, shell and logout leave no browser storage and no secrets", async () => {
    server.use(http.get(`${API}/me`, () => problem(401, "UNAUTHENTICATED")));
    server.use(
      http.post(`${API}/auth/login`, () => HttpResponse.json({ status: "TOTP_REQUIRED" })),
    );
    renderApp("/login");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Email"), "owner@example.test");
    await user.type(screen.getByLabelText("Password"), PASSWORD);
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    server.use(http.get(`${API}/me`, () => HttpResponse.json(makeUser())));
    await user.type(await screen.findByLabelText("Authenticator code"), "123456");
    await user.click(screen.getByRole("button", { name: "Verify and sign in" }));
    await screen.findByRole("heading", { name: "Welcome, Asha Verma" });

    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);

    await user.click(screen.getByRole("button", { name: "Account menu" }));
    await user.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();

    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(storageDump()).not.toContain(PASSWORD);
    expect(storageDump()).not.toContain(TEST_SECRET);
  });

  it("every mutation carries the CSRF header and every request is same-origin", async () => {
    server.use(http.get(`${API}/me`, () => problem(401, "UNAUTHENTICATED")));
    server.use(
      http.post(`${API}/auth/login`, () => HttpResponse.json({ status: "TOTP_REQUIRED" })),
    );
    renderApp("/login");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Email"), "owner@example.test");
    await user.type(screen.getByLabelText("Password"), PASSWORD);
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    server.use(http.get(`${API}/me`, () => HttpResponse.json(makeUser())));
    await user.type(await screen.findByLabelText("Authenticator code"), "123456");
    await user.click(screen.getByRole("button", { name: "Verify and sign in" }));
    await screen.findByRole("heading", { name: "Welcome, Asha Verma" });

    await user.click(screen.getByRole("button", { name: "Account menu" }));
    await user.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    await waitFor(() =>
      expect(recordedRequests.some((r) => r.url.endsWith("/auth/logout"))).toBe(true),
    );

    const mutations = recordedRequests.filter((r) => r.method === "POST");
    expect(mutations.map((r) => r.url.replace(window.location.origin, ""))).toEqual(
      expect.arrayContaining([
        `${API}/auth/login`,
        `${API}/auth/totp/verify`,
        `${API}/auth/logout`,
      ]),
    );
    for (const mutation of mutations) {
      if (mutation.url.endsWith("/auth/login")) continue;
      expect(mutation.csrfHeader).toBe(document.cookie.match(/gb_csrf=([^;]+)/)?.[1] ?? "");
    }
    for (const request of recordedRequests) {
      expect(new URL(request.url).origin).toBe(window.location.origin);
    }
  });

  it("warns when the server could not confirm sign-out, and clears local state anyway", async () => {
    server.use(http.post(`${API}/auth/logout`, () => problem(503, "INTERNAL_ERROR")));
    const user = userEvent.setup();
    const { queryClient } = renderApp("/");
    await screen.findByRole("heading", { name: /^Welcome,/ });

    await user.click(screen.getByRole("button", { name: "Account menu" }));
    await user.click(await screen.findByRole("menuitem", { name: "Sign out" }));

    const warning = await screen.findByRole("alert");
    expect(warning).toHaveTextContent("Sign-out not confirmed");
    expect(warning).toHaveTextContent("The server did not confirm that your session ended");
    expect(screen.getByRole("button", { name: "Retry sign out" })).toBeInTheDocument();
    expect(screen.queryByText("You have been signed out.")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(queryClient.getQueryData(["me"])).toBeUndefined();
  });

  it("treats a 401 from logout as already signed out", async () => {
    server.use(http.post(`${API}/auth/logout`, () => problem(401, "SESSION_EXPIRED")));
    const user = userEvent.setup();
    renderApp("/");
    await screen.findByRole("heading", { name: /^Welcome,/ });
    await user.click(screen.getByRole("button", { name: "Account menu" }));
    await user.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    expect(await screen.findByRole("status")).toHaveTextContent("You have been signed out.");
  });
});
