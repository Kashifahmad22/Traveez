import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { makeUser, TEST_SECRET } from "@/test/fixtures";
import { server, registerMswLifecycle } from "@/test/msw/server";
import { problem } from "@/test/msw/problems";
import { renderApp } from "@/test/render-app";

// The QR image is rendered locally. jsdom has no canvas, so the encoder is replaced with a stub.
vi.mock("qrcode", () => ({
  toDataURL: async () => "data:image/png;base64,QVNEUQ==",
}));

registerMswLifecycle();

const API = "/api/v1";

function meUnauthenticated() {
  server.use(http.get(`${API}/me`, () => problem(401, "UNAUTHENTICATED")));
}

async function signInTo(status: "TOTP_REQUIRED" | "TOTP_ENROLLMENT_REQUIRED") {
  meUnauthenticated();
  server.use(http.post(`${API}/auth/login`, () => HttpResponse.json({ status })));
  renderApp("/login");
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText("Email"), "owner@example.test");
  await user.type(screen.getByLabelText("Password"), "correct horse battery staple");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  return user;
}

describe("TOTP verification", () => {
  it("a valid code signs the user in and opens the shell", async () => {
    const user = await signInTo("TOTP_REQUIRED");
    server.use(http.get(`${API}/me`, () => HttpResponse.json(makeUser())));
    await user.type(await screen.findByLabelText("Authenticator code"), "123456");
    await user.click(screen.getByRole("button", { name: "Verify and sign in" }));
    expect(await screen.findByRole("heading", { name: "Welcome, Asha Verma" })).toBeInTheDocument();
  });

  it("an invalid code shows the code message and clears the field", async () => {
    const user = await signInTo("TOTP_REQUIRED");
    server.use(
      http.post(`${API}/auth/totp/verify`, () =>
        problem(400, "VALIDATION_FAILED", {
          fieldErrors: [{ path: "code", code: "invalid_totp", message: "Invalid code" }],
        }),
      ),
    );
    await user.type(await screen.findByLabelText("Authenticator code"), "000000");
    await user.click(screen.getByRole("button", { name: "Verify and sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That code is not valid. Check your authenticator app and try again.",
    );
    expect(screen.getByLabelText("Authenticator code")).toHaveValue("");
  });

  it("a code that is not six digits is rejected before the request", async () => {
    const user = await signInTo("TOTP_REQUIRED");
    await user.type(await screen.findByLabelText("Authenticator code"), "12ab");
    await user.click(screen.getByRole("button", { name: "Verify and sign in" }));
    expect(await screen.findByText("Enter the 6-digit code")).toBeInTheDocument();
  });
});

describe("TOTP enrolment", () => {
  it("starts enrolment only on click, shows QR and secret, then confirms into the shell", async () => {
    const user = await signInTo("TOTP_ENROLLMENT_REQUIRED");
    let starts = 0;
    server.use(
      http.post(`${API}/auth/totp/enroll/start`, () => {
        starts += 1;
        return HttpResponse.json({
          otpauthUrl: "otpauth://totp/Ghar%20Beyond:owner?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
          secretBase32: TEST_SECRET,
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        });
      }),
    );

    await screen.findByRole("heading", { name: "Set up two-step sign-in" });
    expect(starts).toBe(0);

    await user.click(screen.getByRole("button", { name: "Set up authenticator app" }));
    expect(
      await screen.findByRole("img", {
        name: "QR code to add Ghar Beyond to your authenticator app",
      }),
    ).toBeInTheDocument();
    expect(starts).toBe(1);
    expect(screen.getByTestId("totp-secret")).toHaveTextContent("JBSW Y3DP EHPK 3PXP");

    server.use(http.get(`${API}/me`, () => HttpResponse.json(makeUser())));
    await user.type(screen.getByLabelText("Code from your app"), "654321");
    await user.click(screen.getByRole("button", { name: "Confirm and sign in" }));
    expect(await screen.findByRole("heading", { name: "Welcome, Asha Verma" })).toBeInTheDocument();
  });

  it("cancel signs the pending session out", async () => {
    const user = await signInTo("TOTP_ENROLLMENT_REQUIRED");
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("You have been signed out."),
    );
  });
});
