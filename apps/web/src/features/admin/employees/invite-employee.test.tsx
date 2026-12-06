import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { DEPARTMENT_SALES, uid } from "@/test/admin-fixtures";
import { adminDefaultHandlers, API } from "@/test/msw/admin-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";

registerMswLifecycle();

const ACTIVATION_URL = "https://erp.example.test/activate?token=one-time-token-abcdefghijklmnop";

async function openInvite(user: ReturnType<typeof userEvent.setup>) {
  renderApp("/team/employees");
  await user.click(await screen.findByRole("button", { name: "Invite employee" }));
  return screen.findByRole("dialog", { name: "Invite employee" });
}

describe("invite employee", () => {
  it("requires name, email and primary department before sending", async () => {
    server.use(...adminDefaultHandlers());
    const invite = vi.fn();
    server.use(
      http.post(`${API}/employees/invite`, () => {
        invite();
        return HttpResponse.json({});
      }),
    );
    const user = userEvent.setup();
    const dialog = await openInvite(user);
    await user.click(within(dialog).getByRole("button", { name: "Send invitation" }));
    expect(await within(dialog).findByText("Enter the employee's name.")).toBeInTheDocument();
    expect(within(dialog).getByText("Enter an email address.")).toBeInTheDocument();
    expect(within(dialog).getByText("Choose a primary department.")).toBeInTheDocument();
    expect(invite).not.toHaveBeenCalled();
  });

  it("rejects a malformed phone number with the contract's message", async () => {
    server.use(...adminDefaultHandlers());
    const user = userEvent.setup();
    const dialog = await openInvite(user);
    await user.type(within(dialog).getByLabelText("Full name"), "Meera Nair");
    await user.type(within(dialog).getByLabelText("Email"), "meera@example.test");
    await user.selectOptions(within(dialog).getByLabelText("Primary department"), DEPARTMENT_SALES);
    await user.type(within(dialog).getByLabelText("Phone (optional)"), "98765");
    await user.click(within(dialog).getByRole("button", { name: "Send invitation" }));
    expect(
      await within(dialog).findByText("Phone must be in international format, e.g. +919876543210"),
    ).toBeInTheDocument();
  });

  it("shows the activation link once, with the no-access message, and drops it on close", async () => {
    server.use(...adminDefaultHandlers());
    let body: Record<string, unknown> | undefined;
    server.use(
      http.post(`${API}/employees/invite`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          employeeId: uid(30),
          userId: uid(130),
          activationUrl: ACTIVATION_URL,
          activationExpiresAt: "2026-12-13T10:00:00.000Z",
        });
      }),
    );
    const user = userEvent.setup();
    const dialog = await openInvite(user);
    await user.type(within(dialog).getByLabelText("Full name"), "Meera Nair");
    await user.type(within(dialog).getByLabelText("Email"), "meera@example.test");
    await user.selectOptions(within(dialog).getByLabelText("Primary department"), DEPARTMENT_SALES);
    await user.click(within(dialog).getByRole("button", { name: "Send invitation" }));

    expect(
      await within(dialog).findByText(/They have no access until you grant it on the Access tab/),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("textbox", { name: "Activation link" })).toHaveValue(
      ACTIVATION_URL,
    );
    expect(within(dialog).getByText(/expires on 13 Dec 2026, 15:30 IST/)).toBeInTheDocument();
    expect(body).toEqual({
      name: "Meera Nair",
      email: "meera@example.test",
      primaryDepartmentId: DEPARTMENT_SALES,
    });
    expect(body).not.toHaveProperty("phoneE164");

    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue(ACTIVATION_URL)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Invite employee" }));
    const reopened = await screen.findByRole("dialog", { name: "Invite employee" });
    expect(within(reopened).queryByDisplayValue(ACTIVATION_URL)).not.toBeInTheDocument();
  });

  it("never writes the link or any invite data to browser storage", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.post(`${API}/employees/invite`, () =>
        HttpResponse.json({
          employeeId: uid(30),
          userId: uid(130),
          activationUrl: ACTIVATION_URL,
          activationExpiresAt: "2026-12-13T10:00:00.000Z",
        }),
      ),
    );
    const user = userEvent.setup();
    const dialog = await openInvite(user);
    await user.type(within(dialog).getByLabelText("Full name"), "Meera Nair");
    await user.type(within(dialog).getByLabelText("Email"), "meera@example.test");
    await user.selectOptions(within(dialog).getByLabelText("Primary department"), DEPARTMENT_SALES);
    await user.click(within(dialog).getByRole("button", { name: "Send invitation" }));
    await within(dialog).findByRole("textbox", { name: "Activation link" });
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("shows the server's validation message when the email is already in use", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.post(`${API}/employees/invite`, () =>
        problem(400, "VALIDATION_FAILED", {
          fieldErrors: [
            { path: "email", code: "duplicate", message: "This email is already registered." },
          ],
        }),
      ),
    );
    const user = userEvent.setup();
    const dialog = await openInvite(user);
    await user.type(within(dialog).getByLabelText("Full name"), "Meera Nair");
    await user.type(within(dialog).getByLabelText("Email"), "riya@example.test");
    await user.selectOptions(within(dialog).getByLabelText("Primary department"), DEPARTMENT_SALES);
    await user.click(within(dialog).getByRole("button", { name: "Send invitation" }));
    expect(
      await within(dialog).findByText("This email is already registered."),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(within(dialog).queryByRole("textbox", { name: "Activation link" })).toBeNull(),
    );
  });
});
