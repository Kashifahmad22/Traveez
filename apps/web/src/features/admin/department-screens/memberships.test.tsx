import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { DEPARTMENT_OPS, DEPARTMENT_SALES, RIYA_ID } from "@/test/admin-fixtures";
import { makeGrantedUser } from "@/test/fixtures";
import { adminDefaultHandlers, API } from "@/test/msw/admin-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";

registerMswLifecycle();

const DEPARTMENTS_PATH = `/team/employees/${RIYA_ID}?tab=departments`;

describe("employee Departments tab", () => {
  it("shows the current primary and additional departments", async () => {
    server.use(...adminDefaultHandlers());
    renderApp(DEPARTMENTS_PATH);
    await screen.findByRole("heading", { name: "Riya Sharma" });
    const primary = screen.getByText("Primary").closest("div") as HTMLElement;
    expect(within(primary).getByText("Sales")).toBeInTheDocument();
    const additional = screen.getByText("Additional").closest("div") as HTMLElement;
    expect(within(additional).getByText("None")).toBeInTheDocument();
  });

  it("hides Change departments without employees.edit", async () => {
    server.use(...adminDefaultHandlers());
    server.use(http.get(`${API}/me`, () => HttpResponse.json(makeGrantedUser(["employees.view"]))));
    renderApp(DEPARTMENTS_PATH);
    await screen.findByRole("heading", { name: "Riya Sharma" });
    await screen.findByText("Primary");
    expect(screen.queryByRole("button", { name: "Change departments" })).not.toBeInTheDocument();
  });

  it("excludes the primary from the additional choices and sends the request body", async () => {
    server.use(...adminDefaultHandlers());
    let body: unknown;
    server.use(
      http.put(`${API}/employees/:employeeId/departments`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json([
          { departmentId: DEPARTMENT_OPS, departmentName: "Operations", isPrimary: true },
          { departmentId: DEPARTMENT_SALES, departmentName: "Sales", isPrimary: false },
        ]);
      }),
    );
    const user = userEvent.setup();
    renderApp(DEPARTMENTS_PATH);
    await user.click(await screen.findByRole("button", { name: "Change departments" }));

    // Sales is the primary: it cannot be ticked as additional.
    expect(screen.queryByRole("checkbox", { name: "Sales" })).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Operations" })).not.toBeChecked();

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Primary department" }),
      DEPARTMENT_OPS,
    );
    // Operations is now primary and leaves the list; Sales becomes an additional choice.
    expect(screen.queryByRole("checkbox", { name: "Operations" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Sales" }));

    await user.type(screen.getByLabelText("Reason"), "Covering operations this quarter");
    await user.click(screen.getByRole("button", { name: "Save departments" }));
    expect(await screen.findByText("Departments updated.")).toBeInTheDocument();
    expect(body).toEqual({
      primaryDepartmentId: DEPARTMENT_OPS,
      additionalDepartmentIds: [DEPARTMENT_SALES],
      reason: "Covering operations this quarter",
    });
  });

  it("history shows only the server entries, in the server's order", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(`${API}/employees/:employeeId/departments/history`, () =>
        HttpResponse.json([
          {
            at: "2026-11-02T09:15:00.000Z",
            action: "ADDED",
            departmentId: DEPARTMENT_OPS,
            departmentName: "Operations",
            actorUserId: null,
            reason: "Added for peak season",
          },
          {
            at: "2026-10-01T06:00:00.000Z",
            action: "PRIMARY_CHANGED",
            departmentId: DEPARTMENT_SALES,
            departmentName: null,
            actorUserId: null,
            reason: null,
          },
        ]),
      ),
    );
    renderApp(DEPARTMENTS_PATH);
    const table = await screen.findByRole("table", { name: "Department history" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Added to department");
    expect(rows[0]).toHaveTextContent("Operations");
    expect(rows[0]).toHaveTextContent("Added for peak season");
    expect(rows[1]).toHaveTextContent("Primary department changed");
    expect(rows[1]).toHaveTextContent("Deleted department");
    expect(rows[1]).toHaveTextContent("—");
  });

  it("shows the empty history from the server", async () => {
    server.use(...adminDefaultHandlers());
    renderApp(DEPARTMENTS_PATH);
    expect(await screen.findByText("No department changes recorded.")).toBeInTheDocument();
  });

  it("shows the forbidden state when history is refused", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(`${API}/employees/:employeeId/departments/history`, () => problem(403, "FORBIDDEN")),
    );
    renderApp(DEPARTMENTS_PATH);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You do not have permission for this action.",
    );
  });

  it("shows the reason error from validation without calling the API", async () => {
    server.use(...adminDefaultHandlers());
    let called = false;
    server.use(
      http.put(`${API}/employees/:employeeId/departments`, () => {
        called = true;
        return HttpResponse.json([]);
      }),
    );
    const user = userEvent.setup();
    renderApp(DEPARTMENTS_PATH);
    await user.click(await screen.findByRole("button", { name: "Change departments" }));
    await user.click(screen.getByRole("button", { name: "Save departments" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Reason")).toHaveAttribute("aria-invalid", "true"),
    );
    expect(called).toBe(false);
  });
});
