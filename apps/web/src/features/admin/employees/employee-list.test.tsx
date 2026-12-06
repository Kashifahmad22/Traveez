import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { DEPARTMENT_SALES, RIYA_ID, pageOf, uid } from "@/test/admin-fixtures";
import { makeGrantedUser, makeUser } from "@/test/fixtures";
import { adminDefaultHandlers, API, directoryEmployees } from "@/test/msw/admin-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { stubMatchMedia } from "@/test/match-media";

registerMswLifecycle();

/** Every search string the employees endpoint received, in order. */
function captureListQueries(): string[] {
  const seen: string[] = [];
  server.use(
    http.get(`${API}/employees`, ({ request }) => {
      seen.push(new URL(request.url).search);
      return HttpResponse.json(pageOf(directoryEmployees(), 60));
    }),
  );
  return seen;
}

describe("employee list", () => {
  it("lists employees in a table with status, last login and owner badges", async () => {
    server.use(...adminDefaultHandlers());
    renderApp("/team/employees");
    const table = await screen.findByRole("table", { name: "Employees" });
    expect(within(table).getByRole("link", { name: "Riya Sharma" })).toHaveAttribute(
      "href",
      `/team/employees/${RIYA_ID}`,
    );
    expect(within(table).getByText("Never")).toBeInTheDocument();
    expect(within(table).getByText("Invited")).toBeInTheDocument();
    const ownerRow = within(table).getByRole("row", { name: /Asha Verma/ });
    expect(within(ownerRow).getByText("Owner")).toBeInTheDocument();
  });

  it("requests page 2 when Next is pressed and keeps the page in the URL", async () => {
    const seen: string[] = [];
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(`${API}/employees`, ({ request }) => {
        const url = new URL(request.url);
        seen.push(url.search);
        return HttpResponse.json(
          pageOf(directoryEmployees(), 60, Number(url.searchParams.get("page") ?? 1)),
        );
      }),
    );
    const user = userEvent.setup();
    const { router } = renderApp("/team/employees");
    await screen.findByRole("table", { name: "Employees" });
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(seen.some((search) => search.includes("page=2"))).toBe(true));
    expect(router.state.location.search).toBe("?page=2");
  });

  it("sends the search text as q, only after the user pauses typing", async () => {
    server.use(...adminDefaultHandlers());
    const seen = captureListQueries();
    const user = userEvent.setup();
    renderApp("/team/employees");
    await screen.findByRole("table", { name: "Employees" });
    await user.type(screen.getByLabelText("Search"), "riya");
    await waitFor(() => expect(seen.some((search) => search.includes("q=riya"))).toBe(true));
    const searches = seen.filter((search) => /[?&]q=/.test(search));
    expect(searches.every((search) => /[?&]q=riya(&|$)/.test(search))).toBe(true);
  });

  it("sends the status and department filters as query parameters", async () => {
    server.use(...adminDefaultHandlers());
    const seen = captureListQueries();
    const user = userEvent.setup();
    renderApp("/team/employees");
    await screen.findByRole("table", { name: "Employees" });
    await user.selectOptions(screen.getByLabelText("Status"), "INVITED");
    await waitFor(() =>
      expect(seen.some((search) => search.includes("status=INVITED"))).toBe(true),
    );
    await user.selectOptions(await screen.findByLabelText("Department"), DEPARTMENT_SALES);
    await waitFor(() =>
      expect(seen.some((search) => search.includes(`departmentId=${DEPARTMENT_SALES}`))).toBe(true),
    );
  });

  it("shows the empty state when no employee matches", async () => {
    server.use(...adminDefaultHandlers());
    server.use(http.get(`${API}/employees`, () => HttpResponse.json(pageOf([]))));
    renderApp("/team/employees");
    expect(await screen.findByText("No employees match these filters.")).toBeInTheDocument();
  });

  it("shows a loading state while the list is pending", async () => {
    server.use(...adminDefaultHandlers());
    server.use(http.get(`${API}/employees`, () => new Promise<Response>(() => undefined)));
    renderApp("/team/employees");
    expect(await screen.findByRole("status", { name: "Loading employees" })).toBeInTheDocument();
  });

  it("shows an error with Retry, and Retry loads the list again", async () => {
    server.use(...adminDefaultHandlers());
    let failing = true;
    server.use(
      http.get(`${API}/employees`, () =>
        failing ? problem(500, "INTERNAL_ERROR") : HttpResponse.json(pageOf(directoryEmployees())),
      ),
    );
    const user = userEvent.setup();
    renderApp("/team/employees");
    const retry = await screen.findByRole("button", { name: "Retry" }, { timeout: 6000 });
    failing = false;
    await user.click(retry);
    expect(await screen.findByRole("table", { name: "Employees" })).toBeInTheDocument();
  }, 10_000);

  it("hides Invite employee without employees.create (cosmetic check)", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(`${API}/me`, () =>
        HttpResponse.json(makeGrantedUser(["employees.view"], { employeeId: uid(50) })),
      ),
    );
    renderApp("/team/employees");
    await screen.findByRole("table", { name: "Employees" });
    expect(screen.queryByRole("button", { name: "Invite employee" })).not.toBeInTheDocument();
  });

  it("shows Invite employee to a user with employees.create", async () => {
    server.use(...adminDefaultHandlers());
    renderApp("/team/employees");
    expect(await screen.findByRole("button", { name: "Invite employee" })).toBeInTheDocument();
  });

  it("renders stacked cards instead of a table on narrow screens", async () => {
    const restore = stubMatchMedia(false);
    try {
      server.use(...adminDefaultHandlers());
      renderApp("/team/employees");
      const list = await screen.findByRole("list", { name: "Employees" });
      expect(within(list).getByRole("link", { name: /Riya Sharma/ })).toHaveAttribute(
        "href",
        `/team/employees/${RIYA_ID}`,
      );
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("shows the forbidden state to a viewer without employees.view", async () => {
    server.use(...adminDefaultHandlers());
    server.use(
      http.get(`${API}/me`, () => HttpResponse.json(makeUser({ isOwner: false, permissions: [] }))),
    );
    renderApp("/team/employees");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You do not have permission for this action.",
    );
  });
});
