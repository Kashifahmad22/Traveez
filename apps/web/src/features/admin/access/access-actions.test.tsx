import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import {
  DEV_ID,
  RIYA_ID,
  TEMPLATE_ID,
  accessConfig,
  grant,
  previewFor,
  templates,
} from "@/test/admin-fixtures";
import { adminDefaultHandlers, API } from "@/test/msw/admin-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { makeGrantedUser } from "@/test/fixtures";

registerMswLifecycle();

const ACCESS_PATH = `/team/employees/${RIYA_ID}?tab=access`;
const REASON = "Moving to the enquiry desk";
const TEMPLATE_NAME = "Sales executive";

/** The template grants CRM View at all and Transport View at all, so the grid change is visible. */
function withTransportTemplate() {
  server.use(
    http.get(`${API}/permission-templates`, () =>
      HttpResponse.json([
        {
          ...templates()[0],
          grants: [grant("crm", "view", "all"), grant("transport", "view", "all")],
        },
      ]),
    ),
  );
}

async function openApplyTemplate(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Apply template" }));
  return screen.findByRole("dialog", { name: "Apply a template" });
}

describe("apply template from the Access tab", () => {
  it("previews with merge by default and shows the review panel", async () => {
    server.use(...adminDefaultHandlers());
    let previewBody: unknown;
    server.use(
      http.post(`${API}/employees/:employeeId/access/preview`, async ({ request, params }) => {
        previewBody = await request.json();
        return HttpResponse.json(
          previewFor(accessConfig({ employeeId: String(params.employeeId) }), {
            grants: [grant("crm", "view", "department")],
            sensitive: [],
            maxDiscountBps: 500,
          }),
        );
      }),
    );
    const user = userEvent.setup();
    renderApp(ACCESS_PATH);
    const dialog = await openApplyTemplate(user);
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Template" }),
      TEMPLATE_ID,
    );
    expect(within(dialog).getByRole("radio", { name: /Merge/ })).toBeChecked();
    await user.click(within(dialog).getByRole("button", { name: "Review changes" }));

    expect(
      await within(dialog).findByRole("heading", { name: "Review changes" }),
    ).toBeInTheDocument();
    expect(previewBody).toEqual({ source: "template", templateId: TEMPLATE_ID, mode: "merge" });
    expect(within(dialog).getByRole("button", { name: `Apply ${TEMPLATE_NAME}` })).toBeDisabled();
  });

  it("replace needs the explicit confirmation and sends mode replace", async () => {
    server.use(...adminDefaultHandlers());
    let previewBody: unknown;
    server.use(
      http.post(`${API}/employees/:employeeId/access/preview`, async ({ request, params }) => {
        previewBody = await request.json();
        return HttpResponse.json(
          previewFor(accessConfig({ employeeId: String(params.employeeId) }), {
            grants: [grant("crm", "view", "all")],
            sensitive: [],
            maxDiscountBps: 500,
          }),
        );
      }),
    );
    const user = userEvent.setup();
    renderApp(ACCESS_PATH);
    const dialog = await openApplyTemplate(user);
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Template" }),
      TEMPLATE_ID,
    );
    await user.click(within(dialog).getByRole("radio", { name: /Replace/ }));
    const review = within(dialog).getByRole("button", { name: "Review changes" });
    expect(review).toBeDisabled();
    await user.click(
      within(dialog).getByRole("checkbox", {
        name: "I understand this replaces each employee's access with exactly this template",
      }),
    );
    expect(review).toBeEnabled();
    await user.click(review);
    await within(dialog).findByRole("heading", { name: "Review changes" });
    expect(previewBody).toEqual({ source: "template", templateId: TEMPLATE_ID, mode: "replace" });
  });

  it("delegation violations disable apply", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.post(`${API}/employees/:employeeId/access/preview`, ({ params }) =>
        HttpResponse.json(
          previewFor(
            accessConfig({ employeeId: String(params.employeeId) }),
            { grants: [grant("hotels", "view", "all")], sensitive: [], maxDiscountBps: 500 },
            { violations: [{ code: "GRANT_EXCEEDS_ACTOR", key: "hotels.view", scope: "all" }] },
          ),
        ),
      ),
    );
    const user = userEvent.setup();
    renderApp(ACCESS_PATH);
    const dialog = await openApplyTemplate(user);
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Template" }),
      TEMPLATE_ID,
    );
    await user.click(within(dialog).getByRole("button", { name: "Review changes" }));
    expect(await within(dialog).findByText("You cannot save these changes.")).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Reason for this change"), REASON);
    expect(within(dialog).getByRole("button", { name: `Apply ${TEMPLATE_NAME}` })).toBeDisabled();
  });

  it("sends expectedPermissionsVersion and the reason, and changes the grid only after the server answers", async () => {
    server.use(...adminDefaultHandlers());
    withTransportTemplate();
    let applyBody: Record<string, unknown> | undefined;
    let release: (() => void) | undefined;
    server.use(
      http.post(
        `${API}/employees/:employeeId/access/apply-template`,
        async ({ request, params }) => {
          applyBody = (await request.json()) as Record<string, unknown>;
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          return HttpResponse.json(
            accessConfig({
              employeeId: String(params.employeeId),
              grants: [grant("crm", "view", "all"), grant("transport", "view", "all")],
              templateAppliedId: TEMPLATE_ID,
              permissionsVersion: 5,
            }),
          );
        },
      ),
    );
    const user = userEvent.setup();
    renderApp(ACCESS_PATH);
    const crmView = await screen.findByRole("combobox", { name: "CRM, View" });
    expect(crmView).toHaveValue("department");
    const dialog = await openApplyTemplate(user);
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Template" }),
      TEMPLATE_ID,
    );
    await user.click(within(dialog).getByRole("button", { name: "Review changes" }));
    await within(dialog).findByRole("heading", { name: "Review changes" });
    await user.type(within(dialog).getByLabelText("Reason for this change"), REASON);
    await user.click(within(dialog).getByRole("button", { name: `Apply ${TEMPLATE_NAME}` }));

    await waitFor(() => expect(applyBody).toBeDefined());
    expect(applyBody).toEqual({
      templateId: TEMPLATE_ID,
      mode: "merge",
      expectedPermissionsVersion: 4,
      reason: REASON,
    });
    // Nothing is optimistic: the grid still shows the saved state while the request is open.
    expect(screen.getByRole("combobox", { name: "CRM, View" })).toHaveValue("department");

    release?.();
    expect(await screen.findByText(`Template ${TEMPLATE_NAME} applied.`)).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "CRM, View" })).toHaveValue("all");
    expect(screen.getByRole("combobox", { name: "Transport, View" })).toHaveValue("all");
  });

  it("shows the conflict panel on 409 and does not apply anything", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.post(`${API}/employees/:employeeId/access/apply-template`, () =>
        problem(409, "VERSION_CONFLICT"),
      ),
    );
    const user = userEvent.setup();
    renderApp(ACCESS_PATH);
    const dialog = await openApplyTemplate(user);
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Template" }),
      TEMPLATE_ID,
    );
    await user.click(within(dialog).getByRole("button", { name: "Review changes" }));
    await user.type(await within(dialog).findByLabelText("Reason for this change"), REASON);
    await user.click(within(dialog).getByRole("button", { name: `Apply ${TEMPLATE_NAME}` }));

    expect(
      await screen.findByText(
        "Someone else changed this employee's access while you were editing.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload latest" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Keep my changes and review again" }),
    ).not.toBeInTheDocument();
  });

  it("shows the forbidden message when the server refuses the apply", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.post(`${API}/employees/:employeeId/access/apply-template`, () =>
        problem(403, "FORBIDDEN"),
      ),
    );
    const user = userEvent.setup();
    renderApp(ACCESS_PATH);
    const dialog = await openApplyTemplate(user);
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Template" }),
      TEMPLATE_ID,
    );
    await user.click(within(dialog).getByRole("button", { name: "Review changes" }));
    await user.type(await within(dialog).findByLabelText("Reason for this change"), REASON);
    await user.click(within(dialog).getByRole("button", { name: `Apply ${TEMPLATE_NAME}` }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "You do not have permission to make this change.",
    );
  });
});

describe("copy from employee", () => {
  it("excludes the employee and owners from the search, previews and copies", async () => {
    server.use(...adminDefaultHandlers());
    let previewBody: unknown;
    let copyBody: Record<string, unknown> | undefined;
    server.use(
      http.post(`${API}/employees/:employeeId/access/preview`, async ({ request, params }) => {
        previewBody = await request.json();
        return HttpResponse.json(
          previewFor(accessConfig({ employeeId: String(params.employeeId) }), {
            grants: [grant("hotels", "view", "all")],
            sensitive: ["sensitive.hotel_rates"],
            maxDiscountBps: 2000,
          }),
        );
      }),
      http.post(`${API}/employees/:employeeId/access/copy-from`, async ({ request, params }) => {
        copyBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          accessConfig({ employeeId: String(params.employeeId), permissionsVersion: 5 }),
        );
      }),
    );
    const user = userEvent.setup();
    renderApp(ACCESS_PATH);
    await user.click(await screen.findByRole("button", { name: "Copy from employee" }));
    const dialog = await screen.findByRole("dialog", { name: "Copy access from another employee" });
    await user.type(within(dialog).getByLabelText("Name, email or code"), "a");
    await user.click(within(dialog).getByRole("button", { name: "Search" }));

    const results = await within(dialog).findByRole("list", { name: "Matching employees" });
    expect(within(results).getByRole("button", { name: /Dev Mehta/ })).toBeInTheDocument();
    expect(within(results).getByRole("button", { name: /Lakshmi Iyer/ })).toBeInTheDocument();
    expect(within(results).queryByRole("button", { name: /Riya Sharma/ })).not.toBeInTheDocument();
    expect(within(results).queryByRole("button", { name: /Asha Verma/ })).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: /Dev Mehta/ }));
    expect(previewBody).toEqual({ source: "employee", sourceEmployeeId: DEV_ID });
    expect(
      await within(dialog).findByText(
        "This replaces Riya Sharma's access with Dev Mehta's access.",
      ),
    ).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText("Reason for this change"), REASON);
    await user.click(within(dialog).getByRole("button", { name: "Copy access" }));
    await waitFor(() => expect(copyBody).toBeDefined());
    expect(copyBody).toEqual({
      sourceEmployeeId: DEV_ID,
      expectedPermissionsVersion: 4,
      reason: REASON,
    });
    expect(await screen.findByText("Access copied from Dev Mehta.")).toBeInTheDocument();
  });
});

describe("access actions guard", () => {
  it("disables both actions while the grid has unsaved edits", async () => {
    server.use(...adminDefaultHandlers());
    const user = userEvent.setup();
    renderApp(ACCESS_PATH);
    await user.selectOptions(await screen.findByRole("combobox", { name: "CRM, View" }), "all");
    expect(screen.getByText("Save or discard your changes first.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply template" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Copy from employee" })).toBeDisabled();
  });

  it("does not offer the actions to a viewer without employees.edit", async () => {
    server.use(...adminDefaultHandlers());
    server.use(http.get(`${API}/me`, () => HttpResponse.json(makeGrantedUser(["employees.view"]))));
    renderApp(ACCESS_PATH);
    await screen.findByRole("combobox", { name: "CRM, View" });
    expect(screen.queryByRole("button", { name: "Apply template" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy from employee" })).not.toBeInTheDocument();
  });

  it("does not offer the actions on the viewer's own access", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(`${API}/me`, () =>
        HttpResponse.json(
          makeGrantedUser(["employees.view", "employees.edit"], { employeeId: RIYA_ID }),
        ),
      ),
    );
    renderApp(ACCESS_PATH);
    await screen.findByRole("combobox", { name: "CRM, View" });
    expect(screen.queryByRole("button", { name: "Apply template" })).not.toBeInTheDocument();
  });
});
