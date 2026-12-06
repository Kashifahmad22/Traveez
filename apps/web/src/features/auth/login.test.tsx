import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { server, registerMswLifecycle } from "@/test/msw/server";
import { problem } from "@/test/msw/problems";
import { makeUser } from "@/test/fixtures";
import { renderApp } from "@/test/render-app";

registerMswLifecycle();

const API = "/api/v1";
const PASSWORD = "correct horse battery staple";

function meUnauthenticated() {
  server.use(http.get(`${API}/me`, () => problem(401, "UNAUTHENTICATED")));
}

async function submitLogin(password = PASSWORD) {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText("Email"), "owner@example.test");
  await user.type(screen.getByLabelText("Password"), password);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("login", () => {
  it("AUTHENTICATED opens the shell", async () => {
    meUnauthenticated();
    server.use(
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json({ status: "AUTHENTICATED", user: makeUser() }),
      ),
    );
    renderApp("/login");
    await submitLogin();
    expect(await screen.findByRole("heading", { name: "Welcome, Asha Verma" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
  });

  it("TOTP_REQUIRED goes to the verification page without rendering the shell", async () => {
    meUnauthenticated();
    server.use(
      http.post(`${API}/auth/login`, () => HttpResponse.json({ status: "TOTP_REQUIRED" })),
    );
    renderApp("/login");
    await submitLogin();
    expect(
      await screen.findByRole("heading", { name: "Enter your authenticator code" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
  });

  it("TOTP_ENROLLMENT_REQUIRED goes to the enrolment page", async () => {
    meUnauthenticated();
    server.use(
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json({ status: "TOTP_ENROLLMENT_REQUIRED" }),
      ),
    );
    renderApp("/login");
    await submitLogin();
    expect(
      await screen.findByRole("heading", { name: "Set up two-step sign-in" }),
    ).toBeInTheDocument();
  });

  it("wrong credentials show the generic message and never echo the password", async () => {
    meUnauthenticated();
    server.use(http.post(`${API}/auth/login`, () => problem(401, "UNAUTHENTICATED")));
    renderApp("/login");
    await submitLogin();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Email or password is incorrect.");
    expect(document.body.textContent).not.toContain(PASSWORD);
  });

  it("rate limiting shows the rounded-up wait time", async () => {
    meUnauthenticated();
    server.use(
      http.post(`${API}/auth/login`, () =>
        problem(429, "RATE_LIMITED", { retryAfterSeconds: 541 }),
      ),
    );
    renderApp("/login");
    await submitLogin();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Too many attempts. Try again in 10 minutes.",
    );
  });

  it("the submit button is disabled while the request is pending", async () => {
    meUnauthenticated();
    let release: (() => void) | undefined;
    server.use(
      http.post(`${API}/auth/login`, async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return HttpResponse.json({ status: "TOTP_REQUIRED" });
      }),
    );
    renderApp("/login");
    await submitLogin();
    expect(await screen.findByRole("button", { name: "Signing in..." })).toBeDisabled();
    release?.();
  });
});
