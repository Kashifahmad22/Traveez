import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { adminKeys } from "../query-keys";
import { RIYA_ID, TEMPLATE_ID, pageOf, templates, grant } from "@/test/admin-fixtures";
import { makeGrantedUser } from "@/test/fixtures";
import { adminDefaultHandlers, API, directoryEmployees } from "@/test/msw/admin-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";

registerMswLifecycle();

const OWNER_PATH = "/team/templates";

function asStaff(keys: string[]) {
  server.use(http.get(`${API}/me`, () => HttpResponse.json(makeGrantedUser(keys))));
}

describe("permission templates list", () => {
  it("lists templates with the system badge and the applied count", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(`${API}/permission-templates`, () =>
        HttpResponse.json([
          ...templates(),
          {
            ...templates()[0],
            id: "01970000-0000-7000-8000-000000000099",
            name: "Owner full",
            isSystem: true,
            appliedToEmployees: 1,
          },
        ]),
      ),
    );
    renderApp(OWNER_PATH);
    expect(
      await screen.findByRole("heading", { name: "Permission templates" }),
    ).toBeInTheDocument();
    const row = (await screen.findByRole("link", { name: "Sales executive" })).closest("tr");
    expect(row).toHaveTextContent("3 employees");
    const system = screen.getByRole("link", { name: "Owner full" }).closest("tr");
    expect(within(system as HTMLElement).getByText("System")).toBeInTheDocument();
    expect(within(system as HTMLElement).getByText("1 employee")).toBeInTheDocument();
  });

  it("shows the loading state while the list is pending", async () => {
    server.use(...adminDefaultHandlers());
    server.use(http.get(`${API}/permission-templates`, () => new Promise(() => undefined)));
    renderApp(OWNER_PATH);
    expect(await screen.findByRole("status", { name: "Loading templates" })).toBeInTheDocument();
  });

  it("shows the empty state", async () => {
    server.use(...adminDefaultHandlers());
    server.use(http.get(`${API}/permission-templates`, () => HttpResponse.json([])));
    renderApp(OWNER_PATH);
    expect(await screen.findByText(/No permission templates yet/)).toBeInTheDocument();
  });

  it("shows the error state with retry when the list fails", async () => {
    server.use(...adminDefaultHandlers());
    server.use(http.get(`${API}/permission-templates`, () => problem(500, "INTERNAL_ERROR")));
    renderApp(OWNER_PATH);
    // Server errors are retried before the error state shows (see lib/query-client.ts).
    expect(await screen.findByRole("alert", {}, { timeout: 6000 })).toHaveTextContent(
      "Something went wrong.",
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("shows the forbidden state when the API refuses the read", async () => {
    server.use(...adminDefaultHandlers());
    server.use(http.get(`${API}/permission-templates`, () => problem(403, "FORBIDDEN")));
    renderApp(OWNER_PATH);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You do not have permission for this action.",
    );
  });

  it("shows New template to the owner only", async () => {
    server.use(...adminDefaultHandlers());
    const { unmount } = renderApp(OWNER_PATH);
    expect(await screen.findByRole("link", { name: "New template" })).toBeInTheDocument();
    unmount();

    server.use(...adminDefaultHandlers());
    asStaff(["employees.view"]);
    renderApp(OWNER_PATH);
    await screen.findByRole("link", { name: "Sales executive" });
    expect(screen.queryByRole("link", { name: "New template" })).not.toBeInTheDocument();
  });
});

describe("template detail", () => {
  it("shows the copied-preset text and a read-only grid for staff", async () => {
    server.use(...adminDefaultHandlers());
    asStaff(["employees.view"]);
    renderApp(`/team/templates/${TEMPLATE_ID}`);
    expect(
      await screen.findByText(
        /Editing this template does not change anyone's access until you re-apply it/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "CRM, View" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Edit template" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Re-apply to employees" })).not.toBeInTheDocument();
  });

  it("shows the sensitive keys and the discount in the detail", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(`${API}/permission-templates/:templateId`, () =>
        HttpResponse.json({
          ...templates()[0],
          sensitive: ["sensitive.margins"],
          maxDiscountBps: 1250,
        }),
      ),
    );
    renderApp(`/team/templates/${TEMPLATE_ID}`);
    expect(await screen.findByRole("switch", { name: "Margins" })).toBeChecked();
    expect(screen.getByText(/Maximum discount 12\.5%/)).toBeInTheDocument();
  });

  it("shows Edit to the owner", async () => {
    server.use(...adminDefaultHandlers());
    renderApp(`/team/templates/${TEMPLATE_ID}`);
    expect(await screen.findByRole("link", { name: "Edit template" })).toBeInTheDocument();
  });

  it("shows the not found state for a malformed id", async () => {
    server.use(...adminDefaultHandlers());
    renderApp(`/team/templates/not-a-uuid`);
    expect(await screen.findByRole("alert")).toHaveTextContent("Not found or no access.");
  });
});

describe("template editor", () => {
  it("does not offer New template or Edit to a non-owner with employees.edit", async () => {
    server.use(...adminDefaultHandlers());
    asStaff(["employees.view", "employees.edit"]);
    renderApp(`/team/templates/${TEMPLATE_ID}`);
    await screen.findByRole("heading", { name: "Sales executive" });
    expect(screen.queryByRole("link", { name: "Edit template" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Re-apply to employees" })).toBeInTheDocument();
  });

  it("shows the forbidden state on the editor route for a non-owner", async () => {
    server.use(...adminDefaultHandlers());
    asStaff(["employees.view"]);
    renderApp("/team/templates/new");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You do not have permission for this action.",
    );
  });

  it("creates a template with grants, sensitive keys, discount and reason", async () => {
    server.use(...adminDefaultHandlers());
    let body: Record<string, unknown> | undefined;
    server.use(
      http.post(`${API}/permission-templates`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          { ...templates()[0], id: "01970000-0000-7000-8000-000000000050", name: "Ops lead" },
          { status: 201 },
        );
      }),
    );
    const user = userEvent.setup();
    renderApp("/team/templates/new");
    await user.type(await screen.findByLabelText("Template name"), "Ops lead");
    await user.type(screen.getByLabelText("Description"), "Operations desk");
    await user.selectOptions(screen.getByRole("combobox", { name: "Hotels, View" }), "all");
    await user.click(screen.getByRole("switch", { name: "Hotel rates" }));
    await user.clear(screen.getByLabelText("Maximum discount (%)"));
    await user.type(screen.getByLabelText("Maximum discount (%)"), "7.5");
    await user.type(
      screen.getByLabelText("Reason for this change"),
      "New operations desk template",
    );
    await user.click(screen.getByRole("button", { name: "Create template" }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body).toEqual({
      name: "Ops lead",
      description: "Operations desk",
      grants: [{ module: "hotels", action: "view", scope: "all" }],
      sensitive: ["sensitive.hotel_rates"],
      maxDiscountBps: 750,
      reason: "New operations desk template",
    });
  });

  it("rejects an invalid discount before sending", async () => {
    server.use(...adminDefaultHandlers());
    const create = vi.fn();
    server.use(http.post(`${API}/permission-templates`, () => (create(), HttpResponse.json({}))));
    const user = userEvent.setup();
    renderApp("/team/templates/new");
    await user.type(await screen.findByLabelText("Template name"), "Bad discount");
    await user.clear(screen.getByLabelText("Maximum discount (%)"));
    await user.type(screen.getByLabelText("Maximum discount (%)"), "120");
    await user.type(screen.getByLabelText("Reason for this change"), "Testing the discount rule");
    await user.click(screen.getByRole("button", { name: "Create template" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("0 to 100 with up to two decimals");
    expect(create).not.toHaveBeenCalled();
  });

  it("edits a template with PUT and keeps the existing values", async () => {
    server.use(...adminDefaultHandlers());
    let body: Record<string, unknown> | undefined;
    let url = "";
    server.use(
      http.put(`${API}/permission-templates/:templateId`, async ({ request }) => {
        url = new URL(request.url).pathname;
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ...templates()[0], name: "Senior sales" });
      }),
    );
    const user = userEvent.setup();
    renderApp(`/team/templates/${TEMPLATE_ID}/edit`);
    const name = await screen.findByLabelText("Template name");
    expect(name).toHaveValue("Sales executive");
    await user.clear(name);
    await user.type(name, "Senior sales");
    await user.type(screen.getByLabelText("Reason for this change"), "Promoted the template");
    await user.click(screen.getByRole("button", { name: "Save template" }));
    await waitFor(() => expect(body).toBeDefined());
    expect(url).toBe(`/api/v1/permission-templates/${TEMPLATE_ID}`);
    expect(body).toMatchObject({
      name: "Senior sales",
      grants: [grant("crm", "view", "department")],
      maxDiscountBps: 500,
      reason: "Promoted the template",
    });
  });
});

describe("re-apply to employees", () => {
  function seedEmployeeNames(queryClient: ReturnType<typeof renderApp>["queryClient"]) {
    queryClient.setQueryData(
      adminKeys.employees({ page: 1, pageSize: 25 }),
      pageOf(directoryEmployees()),
    );
  }

  it("defaults to merge and sends the reason with no employee subset", async () => {
    server.use(...adminDefaultHandlers());
    let body: Record<string, unknown> | undefined;
    server.use(
      http.post(`${API}/permission-templates/:templateId/reapply`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ results: [{ employeeId: RIYA_ID, outcome: "UPDATED" }] });
      }),
    );
    const user = userEvent.setup();
    const { queryClient } = renderApp(`/team/templates/${TEMPLATE_ID}`);
    seedEmployeeNames(queryClient);
    await user.click(await screen.findByRole("button", { name: "Re-apply to employees" }));
    const dialog = await screen.findByRole("dialog", { name: "Re-apply template" });
    expect(within(dialog).getByRole("radio", { name: /Merge/ })).toBeChecked();
    expect(within(dialog).queryByRole("checkbox")).not.toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Reason"), "Quarterly template refresh");
    await user.click(within(dialog).getByRole("button", { name: "Re-apply template" }));
    await waitFor(() => expect(body).toBeDefined());
    expect(body).toEqual({ mode: "merge", reason: "Quarterly template refresh" });
    expect(body).not.toHaveProperty("employeeIds");
  });

  it("requires the explicit confirmation before replace can be submitted", async () => {
    server.use(...adminDefaultHandlers());
    let body: Record<string, unknown> | undefined;
    server.use(
      http.post(`${API}/permission-templates/:templateId/reapply`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ results: [] });
      }),
    );
    const user = userEvent.setup();
    renderApp(`/team/templates/${TEMPLATE_ID}`);
    await user.click(await screen.findByRole("button", { name: "Re-apply to employees" }));
    const dialog = await screen.findByRole("dialog", { name: "Re-apply template" });
    await user.click(within(dialog).getByRole("radio", { name: /Replace/ }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Replace removes access");
    await user.type(within(dialog).getByLabelText("Reason"), "Replace every sales login");
    const submit = within(dialog).getByRole("button", { name: "Re-apply template" });
    expect(submit).toBeDisabled();
    await user.click(
      within(dialog).getByRole("checkbox", {
        name: "I understand this replaces each employee's access with exactly this template",
      }),
    );
    expect(submit).toBeEnabled();
    await user.click(submit);
    await waitFor(() => expect(body).toBeDefined());
    expect(body).toMatchObject({ mode: "replace" });
  });

  it("shows the per-employee outcomes with names from the loaded list", async () => {
    server.use(...adminDefaultHandlers());
    const user = userEvent.setup();
    const { queryClient } = renderApp(`/team/templates/${TEMPLATE_ID}`);
    seedEmployeeNames(queryClient);
    await user.click(await screen.findByRole("button", { name: "Re-apply to employees" }));
    const dialog = await screen.findByRole("dialog", { name: "Re-apply template" });
    await user.type(within(dialog).getByLabelText("Reason"), "Quarterly template refresh");
    await user.click(within(dialog).getByRole("button", { name: "Re-apply template" }));

    const results = await screen.findByRole("table", {
      name: "Re-apply outcome for each employee",
    });
    const rows = within(results).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("Riya Sharma");
    expect(rows[0]).toHaveTextContent("Updated");
    expect(rows[1]).toHaveTextContent("Dev Mehta");
    expect(rows[1]).toHaveTextContent("Unchanged");
    expect(rows[2]).toHaveTextContent("Lakshmi Iyer");
    expect(rows[2]).toHaveTextContent("Skipped");
    expect(rows[2]).toHaveTextContent("Deactivated employee");
    expect(screen.getByText(/1 updated, 1 unchanged, 1 skipped/)).toBeInTheDocument();
  });

  it("shows employee ids when no name is cached", async () => {
    server.use(...adminDefaultHandlers());
    const user = userEvent.setup();
    renderApp(`/team/templates/${TEMPLATE_ID}`);
    await user.click(await screen.findByRole("button", { name: "Re-apply to employees" }));
    const dialog = await screen.findByRole("dialog", { name: "Re-apply template" });
    await user.type(within(dialog).getByLabelText("Reason"), "Quarterly template refresh");
    await user.click(within(dialog).getByRole("button", { name: "Re-apply template" }));
    expect(await screen.findByText(RIYA_ID)).toBeInTheDocument();
  });
});
