import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { taskPage } from "@/test/task-fixtures";
import { API } from "@/test/msw/customer-handlers";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";

registerMswLifecycle();

/** Records the query of each task list request (the dashboard links set ?due=). */
function captureTaskQueries() {
  const seen: URLSearchParams[] = [];
  server.use(
    http.get(`${API}/tasks`, ({ request }) => {
      seen.push(new URL(request.url).searchParams);
      return HttpResponse.json(taskPage([]));
    }),
  );
  return seen;
}

describe("follow-ups page: ?due= from the dashboard", () => {
  it("opens the Overdue tab and asks for overdue tasks", async () => {
    const seen = captureTaskQueries();
    renderApp("/sales/follow-ups?due=overdue");
    expect(await screen.findByRole("tab", { name: "Overdue" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(seen.at(-1)?.get("due")).toBe("overdue");
    expect(seen.at(-1)?.get("view")).toBe("assigned");
  });

  it("opens the Today tab for ?due=today", async () => {
    const seen = captureTaskQueries();
    renderApp("/sales/follow-ups?due=today");
    expect(await screen.findByRole("tab", { name: "Today" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(seen.at(-1)?.get("due")).toBe("today");
  });

  it("falls back to Today for an unknown due value", async () => {
    const seen = captureTaskQueries();
    renderApp("/sales/follow-ups?due=upcoming-everything");
    expect(await screen.findByRole("tab", { name: "Today" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(seen.at(-1)?.get("due")).toBe("today");
  });
});
