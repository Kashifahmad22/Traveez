import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { DEPARTMENT_OPS, DEPARTMENT_SALES, departments, pageOf, uid } from "@/test/admin-fixtures";
import { makeUser } from "@/test/fixtures";
import { adminDefaultHandlers, API } from "@/test/msw/admin-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";

registerMswLifecycle();

const ARCHIVED_ID = uid(40);
const SYSTEM_ID = uid(41);

function archivedAndSystemDepartments() {
  return [
    ...departments(),
    { id: ARCHIVED_ID, name: "Old Routes", code: "OLDRT", isSystem: false, archived: true },
    { id: SYSTEM_ID, name: "Management", code: "MGMT", isSystem: true, archived: false },
  ];
}

function withDepartmentList() {
  server.use(
    http.get(`${API}/departments`, ({ request }) => {
      const includeArchived = new URL(request.url).searchParams.get("includeArchived") === "true";
      return HttpResponse.json(
        archivedAndSystemDepartments().filter((d) => includeArchived || !d.archived),
      );
    }),
  );
}

function asUser(overrides: Parameters<typeof makeUser>[0]) {
  server.use(http.get(`${API}/me`, () => HttpResponse.json(makeUser(overrides))));
}

describe("departments list", () => {
  it("lists active departments and shows archived ones only when asked", async () => {
    server.use(...adminDefaultHandlers());
    withDepartmentList();
    const user = userEvent.setup();
    renderApp("/team/departments");
    const sales = await screen.findByRole("link", { name: "Sales" });
    expect(sales.closest("tr")).toHaveTextContent("SALES");
    expect(screen.queryByRole("link", { name: "Old Routes" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("switch", { name: "Show archived" }));
    const archived = await screen.findByRole("link", { name: "Old Routes" });
    expect(archived.closest("tr")).toHaveTextContent("Archived");
  });

  it("shows the system badge on system departments", async () => {
    server.use(...adminDefaultHandlers());
    withDepartmentList();
    renderApp("/team/departments");
    const management = await screen.findByRole("link", { name: "Management" });
    expect(within(management.closest("tr") as HTMLElement).getByText("System")).toBeInTheDocument();
  });

  it("shows the loading, empty and forbidden states", async () => {
    server.use(...adminDefaultHandlers());
    server.use(http.get(`${API}/departments`, () => new Promise(() => undefined)));
    const first = renderApp("/team/departments");
    expect(await screen.findByRole("status", { name: "Loading departments" })).toBeInTheDocument();
    first.unmount();

    server.use(...adminDefaultHandlers());
    server.use(http.get(`${API}/departments`, () => HttpResponse.json([])));
    const second = renderApp("/team/departments");
    expect(await screen.findByText(/No active departments/)).toBeInTheDocument();
    second.unmount();

    server.use(...adminDefaultHandlers());
    server.use(http.get(`${API}/departments`, () => problem(403, "FORBIDDEN")));
    renderApp("/team/departments");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You do not have permission for this action.",
    );
  });

  it("creates a department and uppercases the code", async () => {
    server.use(...adminDefaultHandlers());
    withDepartmentList();
    let body: unknown;
    server.use(
      http.post(`${API}/departments`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(
          { id: uid(50), name: "Logistics", code: "LOGISTICS", isSystem: false, archived: false },
          { status: 201 },
        );
      }),
    );
    const user = userEvent.setup();
    renderApp("/team/departments");
    await user.click(await screen.findByRole("button", { name: "New department" }));
    const dialog = await screen.findByRole("dialog", { name: "New department" });
    await user.type(within(dialog).getByLabelText("Name"), "Logistics");
    const code = within(dialog).getByLabelText("Code");
    await user.type(code, "logistics");
    expect(code).toHaveValue("LOGISTICS");
    await user.click(within(dialog).getByRole("button", { name: "Create department" }));
    expect(await screen.findByText("Department Logistics created.")).toBeInTheDocument();
    expect(body).toEqual({ name: "Logistics", code: "LOGISTICS" });
  });

  it("hides New department below scope all", async () => {
    server.use(...adminDefaultHandlers());
    withDepartmentList();
    asUser({
      isOwner: false,
      permissions: [
        { key: "employees.view", scope: "all" },
        { key: "employees.create", scope: "department" },
      ],
    });
    renderApp("/team/departments");
    await screen.findByRole("link", { name: "Sales" });
    expect(screen.queryByRole("button", { name: "New department" })).not.toBeInTheDocument();
  });
});

describe("department detail", () => {
  it("renames with only the changed field and the reason", async () => {
    server.use(...adminDefaultHandlers());
    let body: unknown;
    server.use(
      http.patch(`${API}/departments/:departmentId`, async ({ request, params }) => {
        body = await request.json();
        return HttpResponse.json({
          id: String(params.departmentId),
          name: "Field sales",
          code: "SALES",
          isSystem: false,
          archived: false,
        });
      }),
    );
    const user = userEvent.setup();
    renderApp(`/team/departments/${DEPARTMENT_SALES}`);
    await user.click(await screen.findByRole("button", { name: "Rename or change code" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename or change code" });
    const name = within(dialog).getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "Field sales");
    await user.type(within(dialog).getByLabelText("Reason"), "Team now covers the field");
    await user.click(within(dialog).getByRole("button", { name: "Save department" }));
    expect(await screen.findByText("Department updated.")).toBeInTheDocument();
    expect(body).toEqual({ name: "Field sales", reason: "Team now covers the field" });
  });

  it("says nothing to update when nothing changed", async () => {
    server.use(...adminDefaultHandlers());
    const user = userEvent.setup();
    renderApp(`/team/departments/${DEPARTMENT_SALES}`);
    await user.click(await screen.findByRole("button", { name: "Rename or change code" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename or change code" });
    await user.type(within(dialog).getByLabelText("Reason"), "Checking the form only");
    await user.click(within(dialog).getByRole("button", { name: "Save department" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Nothing to update");
  });

  it("archive needs a reason and is not offered for system departments", async () => {
    server.use(...adminDefaultHandlers());
    withDepartmentList();
    let body: unknown;
    server.use(
      http.post(`${API}/departments/:departmentId/archive`, async ({ request, params }) => {
        body = await request.json();
        return HttpResponse.json({
          id: String(params.departmentId),
          name: "Operations",
          code: "OPS",
          isSystem: false,
          archived: true,
        });
      }),
    );
    const user = userEvent.setup();
    renderApp(`/team/departments/${DEPARTMENT_OPS}`);
    await user.click(await screen.findByRole("button", { name: "Archive department" }));
    const dialog = await screen.findByRole("dialog", { name: "Archive department" });
    await user.click(within(dialog).getByRole("button", { name: "Archive department" }));
    await waitFor(() =>
      expect(within(dialog).getByLabelText("Reason")).toHaveAttribute("aria-invalid", "true"),
    );
    expect(body).toBeUndefined();
    await user.type(within(dialog).getByLabelText("Reason"), "Routes moved to another desk");
    await user.click(within(dialog).getByRole("button", { name: "Archive department" }));
    await waitFor(() => expect(body).toEqual({ reason: "Routes moved to another desk" }));
  });

  it("does not offer archive for a system department", async () => {
    server.use(...adminDefaultHandlers());
    withDepartmentList();
    renderApp(`/team/departments/${SYSTEM_ID}`);
    await screen.findByRole("heading", { name: "Management" });
    expect(screen.getByRole("button", { name: "Rename or change code" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Archive department" })).not.toBeInTheDocument();
  });

  it("hides rename and archive below scope all", async () => {
    server.use(...adminDefaultHandlers());
    asUser({
      isOwner: false,
      permissions: [
        { key: "employees.view", scope: "all" },
        { key: "employees.edit", scope: "department" },
      ],
    });
    renderApp(`/team/departments/${DEPARTMENT_SALES}`);
    await screen.findByRole("heading", { name: "Sales" });
    expect(screen.queryByRole("button", { name: "Rename or change code" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Archive department" })).not.toBeInTheDocument();
  });

  it("shows members, then requests page 2 when Next is pressed", async () => {
    server.use(...adminDefaultHandlers());
    const pages: string[] = [];
    server.use(
      http.get(`${API}/departments/:departmentId/members`, ({ request }) => {
        const page = new URL(request.url).searchParams.get("page") ?? "1";
        pages.push(page);
        return HttpResponse.json(
          pageOf(
            [
              {
                employeeId: uid(60),
                name: `Member on page ${page}`,
                email: "m@example.test",
                status: "ACTIVE",
                isPrimary: false,
              },
            ],
            30,
            Number(page),
          ),
        );
      }),
    );
    const user = userEvent.setup();
    renderApp(`/team/departments/${DEPARTMENT_SALES}`);
    expect(await screen.findByText("Member on page 1")).toBeInTheDocument();
    expect(screen.getByText("Showing members you can see: 1–1 of 30")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Member on page 2")).toBeInTheDocument();
    expect(pages).toContain("2");
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
  });

  it("shows the empty members state", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(`${API}/departments/:departmentId/members`, () => HttpResponse.json(pageOf([], 0))),
    );
    renderApp(`/team/departments/${DEPARTMENT_SALES}`);
    expect(
      await screen.findByText("No members you can see in this department."),
    ).toBeInTheDocument();
  });

  it("shows not found for an unknown department", async () => {
    server.use(...adminDefaultHandlers());
    withDepartmentList();
    renderApp(`/team/departments/${uid(99)}`);
    expect(await screen.findByRole("alert")).toHaveTextContent("Not found or no access.");
  });
});
