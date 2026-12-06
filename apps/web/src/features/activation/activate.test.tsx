import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { server, registerMswLifecycle } from "@/test/msw/server";
import { problem } from "@/test/msw/problems";
import { renderApp } from "@/test/render-app";

registerMswLifecycle();

const API = "/api/v1";
const TOKEN = "a".repeat(40);
const PASSWORD = "correct horse battery staple";
const INVALID =
  "This activation link is invalid or has expired. Ask your administrator for a new one.";

function meUnauthenticated() {
  server.use(http.get(`${API}/me`, () => problem(401, "UNAUTHENTICATED")));
}

describe("account activation", () => {
  it("removes the token from the address bar and sets the password", async () => {
    meUnauthenticated();
    const bodies: unknown[] = [];
    server.use(
      http.post(`${API}/auth/activate`, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ ok: true });
      }),
    );
    renderApp(`/activate#token=${TOKEN}`);
    const user = userEvent.setup();

    await waitFor(() => expect(window.location.hash).toBe(""));
    expect(window.location.href).not.toContain("token=");

    await user.type(await screen.findByLabelText("New password"), PASSWORD);
    await user.type(screen.getByLabelText("Confirm password"), PASSWORD);
    await user.click(screen.getByRole("button", { name: "Activate account" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Your account is active. Sign in to continue.",
    );
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(bodies).toEqual([{ token: TOKEN, password: PASSWORD }]);
  });

  it("a rejected token shows the invalid-link message", async () => {
    meUnauthenticated();
    server.use(
      http.post(`${API}/auth/activate`, () =>
        problem(400, "VALIDATION_FAILED", {
          fieldErrors: [{ path: "token", code: "invalid_activation", message: "Invalid" }],
        }),
      ),
    );
    renderApp(`/activate#token=${TOKEN}`);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("New password"), PASSWORD);
    await user.type(screen.getByLabelText("Confirm password"), PASSWORD);
    await user.click(screen.getByRole("button", { name: "Activate account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(INVALID);
  });

  it("a link without a token shows the invalid-link message", async () => {
    meUnauthenticated();
    renderApp("/activate");
    expect(await screen.findByRole("alert")).toHaveTextContent(INVALID);
    expect(screen.queryByLabelText("New password")).toBeNull();
  });

  it("mismatched passwords are rejected before the request", async () => {
    meUnauthenticated();
    renderApp(`/activate#token=${TOKEN}`);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("New password"), PASSWORD);
    await user.type(screen.getByLabelText("Confirm password"), "different horse battery");
    await user.click(screen.getByRole("button", { name: "Activate account" }));
    expect(await screen.findByText("Passwords do not match")).toBeInTheDocument();
  });
});
