import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { DEV_ID, LAKSHMI_ID, RIYA_ID, employeeDetail } from "@/test/admin-fixtures";
import { IDS, makeGrantedUser } from "@/test/fixtures";
import { adminDefaultHandlers, API } from "@/test/msw/admin-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";

registerMswLifecycle();

const ACTIVATION_URL = "https://erp.example.test/activate?token=reactivate-token-abcdefghijklmnop";

describe("employee detail", () => {
  it("shows Not found or no access. for an unknown or out-of-scope id", async () => {
    server.use(...adminDefaultHandlers());
    renderApp(`/team/employees/${DEV_ID.slice(0, -1)}9`);
    expect(await screen.findByRole("alert")).toHaveTextContent("Not found or no access.");
  });

  it("shows the forbidden state when the API refuses the read", async () => {
    server.use(...adminDefaultHandlers());
    server.use(http.get(`${API}/employees/:employeeId`, () => problem(403, "FORBIDDEN")));
    renderApp(`/team/employees/${RIYA_ID}`);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You do not have permission for this action.",
    );
  });

  it("sends only the changed profile fields plus the reason", async () => {
    server.use(...adminDefaultHandlers());
    let body: unknown;
    server.use(
      http.patch(`${API}/employees/:employeeId`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(employeeDetail({ designation: "Senior sales executive" }));
      }),
    );
    const user = userEvent.setup();
    renderApp(`/team/employees/${RIYA_ID}`);
    await user.click(await screen.findByRole("button", { name: "Edit profile" }));
    const designation = screen.getByLabelText("Designation");
    await user.clear(designation);
    await user.type(designation, "Senior sales executive");
    await user.type(
      screen.getByLabelText("Reason for this change"),
      "Promoted after the quarterly review",
    );
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByText("Profile updated.")).toBeInTheDocument();
    expect(body).toEqual({
      designation: "Senior sales executive",
      reason: "Promoted after the quarterly review",
    });
  });

  it("says Nothing to update when no profile field changed", async () => {
    server.use(...adminDefaultHandlers());
    const patch = vi.fn();
    server.use(
      http.patch(`${API}/employees/:employeeId`, () => {
        patch();
        return HttpResponse.json(employeeDetail());
      }),
    );
    const user = userEvent.setup();
    renderApp(`/team/employees/${RIYA_ID}`);
    await user.click(await screen.findByRole("button", { name: "Edit profile" }));
    await user.type(screen.getByLabelText("Reason for this change"), "Checking the form only");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByText("Nothing to update")).toBeInTheDocument();
    expect(patch).not.toHaveBeenCalled();
  });

  it("deactivate requires a reason and then calls the endpoint", async () => {
    server.use(...adminDefaultHandlers());
    let body: unknown;
    server.use(
      http.post(`${API}/employees/:employeeId/deactivate`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ ok: true });
      }),
    );
    const user = userEvent.setup();
    renderApp(`/team/employees/${RIYA_ID}`);
    await user.click(await screen.findByRole("button", { name: "Deactivate employee" }));
    const dialog = await screen.findByRole("dialog", { name: "Deactivate employee" });
    expect(within(dialog).getByText(/cannot sign in until reactivated/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Deactivate employee" }));
    await waitFor(() =>
      expect(within(dialog).getByLabelText("Reason")).toHaveAttribute("aria-invalid", "true"),
    );
    expect(body).toBeUndefined();

    await user.type(within(dialog).getByLabelText("Reason"), "Left the company in December");
    await user.click(within(dialog).getByRole("button", { name: "Deactivate employee" }));
    expect(
      await screen.findByText("Employee deactivated. Their sessions have ended."),
    ).toBeInTheDocument();
    expect(body).toEqual({ reason: "Left the company in December" });
  });

  it("does not offer deactivation for the owner", async () => {
    server.use(...adminDefaultHandlers());
    renderApp(`/team/employees/${IDS.employee}`);
    await screen.findByRole("heading", { name: "Asha Verma" });
    expect(screen.queryByRole("button", { name: "Deactivate employee" })).not.toBeInTheDocument();
  });

  it("does not offer deactivation for yourself", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(`${API}/me`, () =>
        HttpResponse.json(
          makeGrantedUser(["employees.view", "employees.edit"], { employeeId: RIYA_ID }),
        ),
      ),
    );
    renderApp(`/team/employees/${RIYA_ID}`);
    await screen.findByRole("heading", { name: "Riya Sharma" });
    expect(screen.queryByRole("button", { name: "Deactivate employee" })).not.toBeInTheDocument();
  });

  it("reactivate shows the activation link once when the API returns one", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.post(`${API}/employees/:employeeId/reactivate`, () =>
        HttpResponse.json({
          status: "INVITED",
          activationUrl: ACTIVATION_URL,
          activationExpiresAt: "2026-12-13T10:00:00.000Z",
        }),
      ),
    );
    const user = userEvent.setup();
    renderApp(`/team/employees/${LAKSHMI_ID}`);
    await user.click(await screen.findByRole("button", { name: "Reactivate employee" }));
    const dialog = await screen.findByRole("dialog", { name: "Reactivate employee" });
    await user.type(within(dialog).getByLabelText("Reason"), "Rejoined the sales team");
    await user.click(within(dialog).getByRole("button", { name: "Reactivate employee" }));
    expect(
      await screen.findByText("Employee reactivated. Share the activation link below."),
    ).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Activation link" })).toHaveValue(ACTIVATION_URL);
  });

  it("switches tabs with the arrow keys and keeps the tab in the URL", async () => {
    server.use(...adminDefaultHandlers());
    const user = userEvent.setup();
    const { router } = renderApp(`/team/employees/${RIYA_ID}`);
    const profileTab = await screen.findByRole("tab", { name: "Profile" });
    expect(profileTab).toHaveAttribute("aria-selected", "true");
    profileTab.focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Access" })).toHaveAttribute("aria-selected", "true"),
    );
    expect(router.state.location.search).toBe("?tab=access");
    expect(screen.getByRole("tab", { name: "Access" })).toHaveFocus();
  });

  it("shows the reissue option only for an invited employee", async () => {
    server.use(...adminDefaultHandlers());
    renderApp(`/team/employees/${DEV_ID}`);
    expect(await screen.findByRole("button", { name: "Reissue invitation" })).toBeInTheDocument();
  });
});

describe("one-time activation link", () => {
  it("can be hidden by the user, and is gone from the screen afterwards", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.post(`${API}/employees/:employeeId/invitation/reissue`, () =>
        HttpResponse.json({
          employeeId: DEV_ID,
          userId: IDS.user,
          activationUrl: ACTIVATION_URL,
          activationExpiresAt: "2026-12-13T10:00:00.000Z",
        }),
      ),
    );
    const user = userEvent.setup();
    renderApp(`/team/employees/${DEV_ID}`);
    await user.click(await screen.findByRole("button", { name: "Reissue invitation" }));
    const dialog = await screen.findByRole("dialog", { name: "Reissue invitation?" });
    await user.click(within(dialog).getByRole("button", { name: "Reissue invitation" }));
    expect(await screen.findByRole("textbox", { name: "Activation link" })).toHaveValue(
      ACTIVATION_URL,
    );
    await user.click(screen.getByRole("button", { name: "Hide link" }));
    expect(screen.queryByRole("textbox", { name: "Activation link" })).not.toBeInTheDocument();
  });
});
