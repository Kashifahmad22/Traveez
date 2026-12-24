import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeGrantedUser, makeUser } from "@/test/fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import {
  PERF_DEV,
  PERF_OUT_OF_SCOPE,
  PERF_RIYA,
  PERIOD_DEC,
  performanceList,
  performanceRow,
} from "@/test/performance-fixtures";
import type { CurrentUser, EmployeePerformance } from "@ghar/contracts";

registerMswLifecycle();

const API = "/api/v1";
const LIST_URL = `${API}/reports/employee-performance`;
const DETAIL_URL = `${API}/employees/:employeeId/performance`;
const FINANCIAL = "sensitive.financial_reports" as const;
const NOW = new Date("2026-12-24T06:30:00Z"); // 12:00 IST on 24 Dec 2026

function asUser(user: CurrentUser) {
  server.use(http.get(`${API}/me`, () => HttpResponse.json(user)));
}

/** Serves the list and records each request's from/to. */
function serveList(items: EmployeePerformance[]) {
  const seen: URLSearchParams[] = [];
  server.use(
    http.get(LIST_URL, ({ request }) => {
      seen.push(new URL(request.url).searchParams);
      return HttpResponse.json(performanceList(items));
    }),
  );
  return seen;
}

const RIYA = performanceRow({
  enquiries: { created: 20, open: 5, won: 8, lost: 7 },
  conversionBps: 4000,
  followUps: { completed: 14, overdueOpen: 2 },
  quotations: { created: 9, converted: 4 },
  bookings: { created: 4, cancelled: 1 },
});
const DEV_NO_ENQUIRIES = performanceRow({
  employeeId: PERF_DEV,
  name: "Dev Mehta",
  enquiries: { created: 0, open: 0, won: 0, lost: 0 },
  conversionBps: null,
  followUps: { completed: 0, overdueOpen: 0 },
  quotations: { created: 0, converted: 0 },
  bookings: { created: 0, cancelled: 0 },
});

function cellsOf(name: string): string[] {
  const row = screen.getByRole("row", { name: new RegExp(name) });
  return within(row)
    .getAllByRole("cell")
    .map((cell) => cell.textContent ?? "");
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("navigation gate", () => {
  it("shows Team performance under Reports only to holders of reports.view", async () => {
    asUser(makeGrantedUser(["reports.view"]));
    renderApp("/");
    expect(await screen.findByRole("link", { name: "Team performance" })).toHaveAttribute(
      "href",
      "/reports/performance",
    );
  });

  it("hides it from a user without reports.view, and the route shows the forbidden state", async () => {
    asUser(makeGrantedUser(["hotels.view"]));
    renderApp("/reports/performance");
    expect(
      await screen.findByText("You do not have permission for this action."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Team performance" })).not.toBeInTheDocument();
  });
});

describe("team performance list", () => {
  it("names the page, the table and the period controls accessibly", async () => {
    asUser(makeUser());
    serveList([RIYA, DEV_NO_ENQUIRIES]);
    renderApp("/reports/performance");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Team performance" }),
    ).toBeVisible();
    expect(await screen.findByRole("table", { name: "Employee performance" })).toBeInTheDocument();
    expect(screen.getByLabelText("From")).toHaveValue(PERIOD_DEC.from);
    expect(screen.getByLabelText("To")).toHaveValue(PERIOD_DEC.to);
    expect(screen.getByRole("button", { name: "This month" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Last month" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Apply" })).toBeEnabled();
    expect(screen.getByRole("link", { name: "Riya Sharma" })).toBeInTheDocument();
  });

  it("requests month to date (IST) by default and renders the server's figures", async () => {
    asUser(makeUser());
    const seen = serveList([RIYA, DEV_NO_ENQUIRIES]);
    renderApp("/reports/performance");
    await screen.findByRole("table", { name: "Employee performance" });
    expect(seen[0]?.get("from")).toBe("2026-12-01");
    expect(seen[0]?.get("to")).toBe("2026-12-24");
    expect(cellsOf("Riya Sharma")).toEqual([
      "Riya Sharma",
      "20",
      "8",
      "7",
      "5",
      "40.00%",
      "14",
      "2",
      "9",
      "4",
      "4",
      "1",
    ]);
  });

  it("shows an em dash for a null conversion", async () => {
    asUser(makeUser());
    serveList([RIYA, DEV_NO_ENQUIRIES]);
    renderApp("/reports/performance");
    await screen.findByRole("table", { name: "Employee performance" });
    expect(cellsOf("Dev Mehta")[5]).toBe("—");
  });

  it("has no totals row and shows the figures note", async () => {
    asUser(makeUser());
    serveList([RIYA, DEV_NO_ENQUIRIES]);
    renderApp("/reports/performance");
    await screen.findByRole("table", { name: "Employee performance" });
    expect(screen.queryByText("Total")).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "Figures count records by their current owner, by creation date. Revenue is accepted booking value, not cash received.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Overdue follow-ups are open tasks due before 24 Dec 2026 (IST)."),
    ).toBeInTheDocument();
  });

  it("hides the Revenue column without sensitive.financial_reports, even if rows carry revenue", async () => {
    asUser(makeGrantedUser(["reports.view"]));
    serveList([performanceRow({ revenuePaise: "12345678" })]);
    renderApp("/reports/performance");
    await screen.findByRole("table", { name: "Employee performance" });
    expect(screen.queryByRole("columnheader", { name: "Revenue" })).not.toBeInTheDocument();
    expect(screen.queryByText("₹1,23,456.78")).not.toBeInTheDocument();
  });

  it("shows Revenue with the key, formatted as paise in en-IN grouping", async () => {
    asUser(makeGrantedUser(["reports.view"], { sensitive: [FINANCIAL] }));
    serveList([performanceRow({ revenuePaise: "12345678" }), DEV_NO_ENQUIRIES]);
    renderApp("/reports/performance");
    await screen.findByRole("table", { name: "Employee performance" });
    expect(screen.getByRole("columnheader", { name: "Revenue" })).toBeInTheDocument();
    expect(cellsOf("Riya Sharma").at(-1)).toBe("₹1,23,456.78");
  });

  it("omits the Revenue column when the key is held but no row carries revenuePaise", async () => {
    asUser(makeGrantedUser(["reports.view"], { sensitive: [FINANCIAL] }));
    serveList([RIYA]);
    renderApp("/reports/performance");
    await screen.findByRole("table", { name: "Employee performance" });
    expect(screen.queryByRole("columnheader", { name: "Revenue" })).not.toBeInTheDocument();
  });

  it("quick periods send the right from and to", async () => {
    asUser(makeUser());
    const seen = serveList([RIYA]);
    const user = userEvent.setup();
    renderApp("/reports/performance");
    await screen.findByRole("table", { name: "Employee performance" });

    await user.click(screen.getByRole("button", { name: "Last month" }));
    expect(seen.at(-1)?.get("from")).toBe("2026-11-01");
    expect(seen.at(-1)?.get("to")).toBe("2026-11-30");
    expect(screen.getByLabelText("From")).toHaveValue("2026-11-01");

    await user.click(screen.getByRole("button", { name: "This month" }));
    await screen.findByRole("table", { name: "Employee performance" });
    expect(seen.at(-1)?.get("from")).toBe("2026-12-01");
    expect(seen.at(-1)?.get("to")).toBe("2026-12-24");
  });

  it("Apply sends the typed range", async () => {
    asUser(makeUser());
    const seen = serveList([RIYA]);
    const user = userEvent.setup();
    renderApp("/reports/performance");
    await screen.findByRole("table", { name: "Employee performance" });
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-12-10" } });
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByRole("table", { name: "Employee performance" });
    expect(seen.at(-1)?.get("from")).toBe("2026-12-10");
    expect(seen.at(-1)?.get("to")).toBe("2026-12-24");
  });

  it("disables Apply when To is before From", async () => {
    asUser(makeUser());
    serveList([RIYA]);
    renderApp("/reports/performance");
    await screen.findByRole("table", { name: "Employee performance" });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-11-30" } });
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
    expect(screen.getByText("To must not be before From.")).toBeInTheDocument();
  });

  it("disables Apply when the range exceeds 366 days", async () => {
    asUser(makeUser());
    serveList([RIYA]);
    renderApp("/reports/performance");
    await screen.findByRole("table", { name: "Employee performance" });
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2025-12-01" } });
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
    expect(screen.getByText("Choose at most 366 days.")).toBeInTheDocument();
  });

  it("shows the API's message near the picker for a rejected range (400)", async () => {
    asUser(makeUser());
    server.use(http.get(LIST_URL, () => problem(400, "VALIDATION_FAILED")));
    renderApp("/reports/performance");
    expect(await screen.findByRole("alert")).toHaveTextContent("Validation failed");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows an empty state when no employee is in scope", async () => {
    asUser(makeUser());
    serveList([]);
    renderApp("/reports/performance");
    expect(await screen.findByText("No employees to show for this period.")).toBeInTheDocument();
  });
});

describe("employee performance detail", () => {
  it("opens from the list with the same period and shows labelled cards", async () => {
    asUser(makeGrantedUser(["reports.view"], { sensitive: [FINANCIAL] }));
    serveList([performanceRow({ revenuePaise: "500000" })]);
    const detailQueries: URLSearchParams[] = [];
    server.use(
      http.get(DETAIL_URL, ({ request }) => {
        detailQueries.push(new URL(request.url).searchParams);
        return HttpResponse.json(performanceRow({ revenuePaise: "500000" }));
      }),
    );
    const user = userEvent.setup();
    renderApp("/reports/performance");
    await user.click(await screen.findByRole("link", { name: "Riya Sharma" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Riya Sharma" })).toBeVisible();
    expect(detailQueries.at(-1)?.get("from")).toBe("2026-12-01");
    expect(detailQueries.at(-1)?.get("to")).toBe("2026-12-24");
    expect(cardValue("Enquiries")).toBe("20");
    expect(cardValue("Won")).toBe("8");
    expect(cardValue("Lost")).toBe("7");
    expect(cardValue("Open")).toBe("5");
    expect(cardValue("Conversion")).toBe("40.00%");
    expect(cardValue("Follow-ups done")).toBe("14");
    expect(cardValue("Overdue follow-ups")).toBe("2");
    expect(cardValue("Quotations")).toBe("9");
    expect(cardValue("Converted")).toBe("4");
    expect(cardValue("Bookings")).toBe("4");
    expect(cardValue("Cancelled")).toBe("1");
    expect(cardValue("Revenue")).toBe("₹5,000.00");
  });

  it("hides the Revenue card without the key", async () => {
    asUser(makeUser({ isOwner: false, permissions: [{ key: "reports.view", scope: "all" }] }));
    server.use(http.get(DETAIL_URL, () => HttpResponse.json(performanceRow())));
    renderApp(`/reports/performance/${PERF_RIYA}`);
    await screen.findByRole("heading", { level: 1, name: "Riya Sharma" });
    expect(screen.queryByText("Revenue", { selector: "dt" })).not.toBeInTheDocument();
  });

  it("shows Not found or no access. for an out-of-scope or missing employee (404)", async () => {
    asUser(makeUser());
    renderApp(`/reports/performance/${PERF_OUT_OF_SCOPE}?from=2026-12-01&to=2026-12-24`);
    expect(await screen.findByRole("alert")).toHaveTextContent("Not found or no access.");
  });

  it("shows Not found for a malformed id without calling the API", async () => {
    asUser(makeUser());
    renderApp("/reports/performance/not-a-uuid");
    expect(await screen.findByRole("alert")).toHaveTextContent("Not found or no access.");
  });

  it("links back to the list with the same period", async () => {
    asUser(makeUser());
    server.use(http.get(DETAIL_URL, () => HttpResponse.json(performanceRow())));
    renderApp(`/reports/performance/${PERF_RIYA}?from=2026-11-01&to=2026-11-30`);
    const back = await screen.findByRole("link", { name: "← Back to team performance" });
    expect(back).toHaveAttribute("href", "/reports/performance?from=2026-11-01&to=2026-11-30");
  });
});

/** The value of the stat card whose label is `label` (its dt sits inside the card's div). */
function cardValue(label: string): string | null | undefined {
  const term = screen.getByText(label, { selector: "dt" });
  return term.parentElement?.querySelector("dd")?.textContent;
}
