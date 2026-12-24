import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeGrantedUser, makeUser } from "@/test/fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import {
  SUMMARY_DEPARTMENT_SCOPED,
  SUMMARY_NO_MONEY,
  SUMMARY_WITH_MONEY,
  businessSummary,
  summaryRow,
} from "@/test/business-summary-fixtures";
import type { CurrentUser } from "@ghar/contracts";
import { summaryCarriesMoney } from "./business-summary-model";

registerMswLifecycle();

const API = "/api/v1";
const URL_BS = `${API}/reports/business-summary`;
const NOW = new Date("2026-12-24T06:30:00Z"); // 12:00 IST on 24 Dec 2026

function asUser(user: CurrentUser) {
  server.use(http.get(`${API}/me`, () => HttpResponse.json(user)));
}

/** Serves the summary and records each request's query string. */
function serveSummary(body: ReturnType<typeof businessSummary>) {
  const seen: URLSearchParams[] = [];
  server.use(
    http.get(URL_BS, ({ request }) => {
      seen.push(new URL(request.url).searchParams);
      return HttpResponse.json(body);
    }),
  );
  return seen;
}

/** The row's cell texts in column order (first cell is the department or Total label). */
function cellsIn(row: HTMLElement): string[] {
  return Array.from(row.children).map((cell) => cell.textContent ?? "");
}

function cellsOf(name: string): string[] {
  return cellsIn(screen.getByRole("row", { name: new RegExp(`^${name}`) }));
}

function totalCells(): string[] {
  return cellsIn(screen.getByRole("row", { name: "Total" }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("navigation gate", () => {
  it("shows Business summary under Reports to a department-scoped holder", async () => {
    asUser(
      makeUser({ isOwner: false, permissions: [{ key: "reports.view", scope: "department" }] }),
    );
    renderApp("/");
    expect(await screen.findByRole("link", { name: "Business summary" })).toHaveAttribute(
      "href",
      "/reports/business",
    );
  });

  it("shows it to an all-scope holder", async () => {
    asUser(makeGrantedUser(["reports.view"]));
    renderApp("/");
    expect(await screen.findByRole("link", { name: "Business summary" })).toBeInTheDocument();
  });

  it("hides it from an own-scope holder, who still sees Team performance", async () => {
    asUser(makeUser({ isOwner: false, permissions: [{ key: "reports.view", scope: "own" }] }));
    renderApp("/");
    expect(await screen.findByRole("link", { name: "Team performance" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Business summary" })).not.toBeInTheDocument();
  });

  it("the route shows the forbidden state to an own-scope holder", async () => {
    asUser(makeUser({ isOwner: false, permissions: [{ key: "reports.view", scope: "own" }] }));
    renderApp("/reports/business");
    expect(
      await screen.findByText("You do not have permission for this action."),
    ).toBeInTheDocument();
  });
});

describe("business summary table", () => {
  it("names the page, the table and the period controls accessibly", async () => {
    asUser(makeGrantedUser(["reports.view"], { sensitive: ["sensitive.financial_reports"] }));
    serveSummary(SUMMARY_WITH_MONEY);
    renderApp("/reports/business");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Business summary" }),
    ).toBeVisible();
    expect(
      await screen.findByRole("table", { name: "Business summary by department" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "Total" })).toBeInTheDocument();
    expect(screen.getByLabelText("From")).toHaveValue("2026-12-01");
    expect(screen.getByLabelText("To")).toHaveValue("2026-12-24");
    expect(screen.getByRole("button", { name: "This month" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Last month" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Apply" })).toBeEnabled();
  });

  it("requests month to date (IST) and renders the server's figures, including No department", async () => {
    asUser(makeGrantedUser(["reports.view"], { sensitive: ["sensitive.financial_reports"] }));
    const seen = serveSummary(SUMMARY_WITH_MONEY);
    renderApp("/reports/business");
    await screen.findByRole("table", { name: "Business summary by department" });
    expect(seen[0]?.get("from")).toBe("2026-12-01");
    expect(seen[0]?.get("to")).toBe("2026-12-24");
    expect(cellsOf("Sales")).toEqual([
      "Sales",
      "10",
      "4",
      "40.00%",
      "6",
      "3",
      "1",
      "₹2,50,000.00",
      "₹1,23,456.78",
      "₹10,000.00",
    ]);
    expect(cellsOf("Operations")[3]).toBe("20.00%");
    expect(cellsOf("No department")).toEqual([
      "No department",
      "2",
      "0",
      "0.00%",
      "0",
      "0",
      "0",
      "₹0.00",
      "₹0.00",
      "₹0.00",
    ]);
  });

  it("shows the Total row as a distinct footer row with the server's total", async () => {
    asUser(makeGrantedUser(["reports.view"], { sensitive: ["sensitive.financial_reports"] }));
    serveSummary(SUMMARY_WITH_MONEY);
    renderApp("/reports/business");
    await screen.findByRole("table", { name: "Business summary by department" });
    expect(totalCells()).toEqual([
      "Total",
      "17",
      "5",
      "29.41%",
      "8",
      "4",
      "1",
      "₹3,00,000.00",
      "₹1,22,956.78",
      "₹10,000.00",
    ]);
    const footer = screen.getByRole("row", { name: "Total" }).closest("tfoot");
    expect(footer).not.toBeNull();
    expect(screen.getAllByRole("row", { name: "Total" })).toHaveLength(1);
  });

  it("shows the no-department and total labels only as the server sends them", async () => {
    asUser(makeGrantedUser(["reports.view"], { sensitive: ["sensitive.financial_reports"] }));
    serveSummary(SUMMARY_WITH_MONEY);
    renderApp("/reports/business");
    await screen.findByRole("table", { name: "Business summary by department" });
    expect(screen.getByRole("rowheader", { name: "Total" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "No department" })).toBeInTheDocument();
  });

  it("shows the records note under the table", async () => {
    asUser(makeUser());
    serveSummary(SUMMARY_NO_MONEY);
    renderApp("/reports/business");
    expect(
      await screen.findByText(
        "Records count for their department, by creation date. Booked is accepted booking value; Collected is net cash received in the period (TCS excluded); Receivable is what customers owe today.",
      ),
    ).toBeInTheDocument();
  });
});

describe("money columns", () => {
  it("shows Booked, Collected and Receivable when the response carries the money keys", async () => {
    asUser(makeGrantedUser(["reports.view"], { sensitive: ["sensitive.financial_reports"] }));
    serveSummary(SUMMARY_WITH_MONEY);
    renderApp("/reports/business");
    const table = await screen.findByRole("table", { name: "Business summary by department" });
    expect(within(table).getByRole("columnheader", { name: "Booked" })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "Collected" })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "Receivable" })).toBeInTheDocument();
  });

  it("omits the money columns when the response has no money keys", async () => {
    asUser(makeUser({ isOwner: false, permissions: [{ key: "reports.view", scope: "all" }] }));
    serveSummary(SUMMARY_NO_MONEY);
    renderApp("/reports/business");
    const table = await screen.findByRole("table", { name: "Business summary by department" });
    expect(within(table).queryByRole("columnheader", { name: "Booked" })).not.toBeInTheDocument();
    expect(
      within(table).queryByRole("columnheader", { name: "Collected" }),
    ).not.toBeInTheDocument();
    expect(
      within(table).queryByRole("columnheader", { name: "Receivable" }),
    ).not.toBeInTheDocument();
    expect(cellsOf("Sales")).toEqual(["Sales", "10", "4", "40.00%", "6", "3", "1"]);
    expect(totalCells()).toEqual(["Total", "17", "5", "29.41%", "8", "4", "1"]);
  });

  it("shows a negative collected amount with a minus sign", async () => {
    asUser(makeGrantedUser(["reports.view"], { sensitive: ["sensitive.financial_reports"] }));
    serveSummary(SUMMARY_WITH_MONEY);
    renderApp("/reports/business");
    await screen.findByRole("table", { name: "Business summary by department" });
    expect(cellsOf("Operations")).toContain("-₹500.00");
  });

  it("detects the money keys from the rows and the total", () => {
    expect(summaryCarriesMoney(SUMMARY_WITH_MONEY)).toBe(true);
    expect(summaryCarriesMoney(SUMMARY_NO_MONEY)).toBe(false);
  });
});

describe("department scope", () => {
  it("shows only the server's departments and no No department row", async () => {
    asUser(
      makeUser({ isOwner: false, permissions: [{ key: "reports.view", scope: "department" }] }),
    );
    serveSummary(SUMMARY_DEPARTMENT_SCOPED);
    renderApp("/reports/business");
    await screen.findByRole("table", { name: "Business summary by department" });
    expect(screen.queryByRole("cell", { name: "No department" })).not.toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Sales" })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "Total" })).toBeInTheDocument();
  });
});

describe("states", () => {
  it("shows the permission-denied state on 403", async () => {
    asUser(makeGrantedUser(["reports.view"]));
    server.use(
      http.get(URL_BS, () => problem(403, "FORBIDDEN", { requiredPermission: "reports.view" })),
    );
    renderApp("/reports/business");
    expect(
      await screen.findByText("You do not have permission for this action."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows the API's message near the picker for a rejected range (400)", async () => {
    asUser(makeUser());
    server.use(http.get(URL_BS, () => problem(400, "VALIDATION_FAILED")));
    renderApp("/reports/business");
    expect(await screen.findByRole("alert")).toHaveTextContent("Validation failed");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows the empty state when there are no departments", async () => {
    asUser(makeUser());
    serveSummary(businessSummary([], summaryRow({ department: null })));
    renderApp("/reports/business");
    expect(await screen.findByText("No departments to show for this period.")).toBeInTheDocument();
  });

  it("applies This month and Last month through the URL", async () => {
    asUser(makeUser());
    const seen = serveSummary(SUMMARY_NO_MONEY);
    renderApp("/reports/business");
    await screen.findByRole("table", { name: "Business summary by department" });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Last month" }));
    await screen.findByRole("table", { name: "Business summary by department" });
    expect(seen.at(-1)?.get("from")).toBe("2026-11-01");
    expect(seen.at(-1)?.get("to")).toBe("2026-11-30");
  });

  it("blocks Apply for a range longer than 366 days", async () => {
    asUser(makeUser());
    serveSummary(SUMMARY_NO_MONEY);
    renderApp("/reports/business");
    await screen.findByRole("table", { name: "Business summary by department" });
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2025-12-01" } });
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
    expect(screen.getByText("Choose at most 366 days.")).toBeInTheDocument();
  });
});
