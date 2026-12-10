import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { makeGrantedUser } from "@/test/fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { task } from "@/test/task-fixtures";
import { API, paramsOf, serveTasks } from "../task-test-helpers";

registerMswLifecycle();

const PAGE = "/sales/follow-ups";
const FORBIDDEN = "You do not have permission for this action.";

function asGrantedUser(keys: string[]) {
  server.use(http.get(`${API}/me`, () => HttpResponse.json(makeGrantedUser(keys))));
}

function rowOf(title: string) {
  return screen.getByRole("heading", { level: 3, name: title }).closest("li") as HTMLElement;
}

describe("My tasks: access", () => {
  it("shows the Follow-ups nav item to a user with followups.view", async () => {
    renderApp("/");
    expect(await screen.findByRole("link", { name: "Follow-ups" })).toBeInTheDocument();
  });

  it("hides the Follow-ups nav item without followups.view", async () => {
    asGrantedUser(["customers.view"]);
    renderApp("/");
    expect(await screen.findByRole("link", { name: "Customers" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Follow-ups" })).toBeNull();
  });

  it("shows the forbidden state on the page without followups.view", async () => {
    asGrantedUser(["customers.view"]);
    renderApp(PAGE);
    expect(await screen.findByText(FORBIDDEN)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1, name: "Follow-ups" })).toBeNull();
  });
});

describe("My tasks: tabs and status filter", () => {
  it("opens on Today with status Open and the server paging", async () => {
    const seen = serveTasks([task()]);
    renderApp(PAGE);
    await screen.findByRole("heading", { level: 1, name: "Follow-ups" });
    await waitFor(() =>
      expect(paramsOf(seen.at(-1))).toEqual({
        view: "assigned",
        due: "today",
        status: "OPEN",
        page: "1",
        pageSize: "25",
      }),
    );
  });

  it.each([
    ["Overdue", { view: "assigned", due: "overdue" }],
    ["Upcoming", { view: "assigned", due: "upcoming" }],
    ["No due date", { view: "assigned", due: "none" }],
    ["Created by me", { view: "created" }],
    ["All", { view: "all" }],
  ])("the %s tab sends the matching view and filters", async (label, expected) => {
    const user = userEvent.setup();
    const seen = serveTasks([task()]);
    renderApp(PAGE);
    await screen.findByRole("heading", { level: 1, name: "Follow-ups" });
    await user.click(screen.getByRole("tab", { name: label }));
    await waitFor(() =>
      expect(paramsOf(seen.at(-1))).toEqual({
        ...expected,
        status: "OPEN",
        page: "1",
        pageSize: "25",
      }),
    );
  });

  it("sends the chosen status and says that due filters apply to open tasks", async () => {
    const user = userEvent.setup();
    const seen = serveTasks([]);
    renderApp(PAGE);
    await screen.findByRole("heading", { level: 1, name: "Follow-ups" });
    await user.selectOptions(screen.getByRole("combobox", { name: "Status" }), "DONE");
    await waitFor(() => expect(paramsOf(seen.at(-1)).status).toBe("DONE"));
    expect(screen.getByText("Due filters apply to open tasks.")).toBeInTheDocument();
  });
});

describe("My tasks: rows", () => {
  it("shows the type, the Private badge, the IST due time and the assignee", async () => {
    serveTasks([task({ isPrivate: true })]);
    renderApp(PAGE);
    const row = await waitFor(() => rowOf("Call Meera about dates"));
    expect(within(row).getByText("Follow-up")).toBeInTheDocument();
    expect(within(row).getByText("Private")).toBeInTheDocument();
    expect(within(row).getByText(/11 Dec 2026, 10:00 IST/)).toBeInTheDocument();
    expect(within(row).getByText(/Assigned to Asha Verma/)).toBeInTheDocument();
  });

  it("shows the Overdue badge only when the server says the task is overdue", async () => {
    serveTasks([task({ isOverdue: true })]);
    renderApp(PAGE);
    const row = await waitFor(() => rowOf("Call Meera about dates"));
    expect(within(row).getByText("Overdue")).toBeInTheDocument();
  });

  it("shows 'Customer (no access)' and never the name when the view has no customer", async () => {
    serveTasks([task({ customer: undefined })]);
    renderApp(PAGE);
    expect(await screen.findByText("Customer (no access)")).toBeInTheDocument();
    expect(screen.queryByText("Meera Kapoor")).toBeNull();
  });

  it("shows the linked customer's name when the view carries it", async () => {
    serveTasks([task()]);
    renderApp(PAGE);
    expect(await screen.findByRole("link", { name: "Meera Kapoor" })).toBeInTheDocument();
  });

  it("shows no action buttons when allowedActions is empty", async () => {
    serveTasks([task({ allowedActions: [] })]);
    renderApp(PAGE);
    const row = await waitFor(() => rowOf("Call Meera about dates"));
    expect(within(row).queryAllByRole("button")).toHaveLength(0);
  });

  it("shows only the actions the server allows", async () => {
    serveTasks([task({ allowedActions: ["complete"] })]);
    renderApp(PAGE);
    const row = await waitFor(() => rowOf("Call Meera about dates"));
    expect(within(row).getByRole("button", { name: /^Mark done:/ })).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: /^Edit:/ })).toBeNull();
    expect(within(row).queryByRole("button", { name: /^Cancel task:/ })).toBeNull();
    expect(within(row).queryByRole("button", { name: /^Reassign:/ })).toBeNull();
  });
});

describe("My tasks: paging and states", () => {
  it("shows the total and moves to the next page", async () => {
    const user = userEvent.setup();
    const seen = serveTasks([task()], [], 60);
    renderApp(PAGE);
    expect(await screen.findByText("Showing 1–25 of 60")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(paramsOf(seen.at(-1)).page).toBe("2"));
    expect(await screen.findByText("Showing 26–50 of 60")).toBeInTheDocument();
  });

  it("shows the empty message for the tab", async () => {
    serveTasks([]);
    renderApp(PAGE);
    expect(await screen.findByText("Nothing is due today.")).toBeInTheDocument();
  });

  it("shows the error state with a retry when the list fails", async () => {
    server.use(http.get(`${API}/tasks`, () => problem(500, "INTERNAL_ERROR")));
    renderApp(PAGE);
    expect(
      await screen.findByRole("button", { name: "Retry" }, { timeout: 6000 }),
    ).toBeInTheDocument();
  });
});
