import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { describe, expect, it } from "vitest";
import { bookingSummary, BOOKING_ONE, BOOKING_TWO } from "@/test/booking-fixtures";
import { at } from "@/test/at";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { ALL_QUOTATION_KEYS } from "@/features/quotations/quotation-test-helpers";
import { BOOKINGS_PATH, BOOKINGS_URL, serveList, serveUserKeys } from "../booking-test-helpers";

registerMswLifecycle();

function rowsOf(table: HTMLElement) {
  return within(table).getAllByRole("row").slice(1);
}

describe("bookings list", () => {
  it("renders number, customer, dates, travellers, total and status for each row", async () => {
    serveList({
      items: [
        bookingSummary(),
        bookingSummary({
          id: BOOKING_TWO,
          number: "B-2026-0002",
          customerName: "Karan Mehta",
          status: "CONFIRMED",
          travelStart: null,
          travelEnd: null,
          totalPaise: "15050000",
        }),
      ],
      page: 1,
      pageSize: 25,
      total: 2,
    });
    renderApp(BOOKINGS_PATH);
    const table = await screen.findByRole("table");
    const rows = rowsOf(table);
    const first = at(rows, 0);
    const second = at(rows, 1);
    expect(within(first).getByRole("link", { name: "B-2026-0001" })).toHaveAttribute(
      "href",
      `/trips/bookings/${BOOKING_ONE}`,
    );
    expect(within(first).getByText("Meera Iyer")).toBeInTheDocument();
    expect(within(first).getByText("20 Dec 2026 to 23 Dec 2026")).toBeInTheDocument();
    expect(within(first).getByText("2 adults, 1 child, 0 infants")).toBeInTheDocument();
    expect(within(first).getByText("₹12,000.00")).toBeInTheDocument();
    expect(within(first).getByText("Pending confirmation")).toBeInTheDocument();
    expect(within(second).getByText("₹1,50,500.00")).toBeInTheDocument();
    expect(within(second).getByText("Not set")).toBeInTheDocument();
    expect(screen.getByText("Showing 1–2 of 2")).toBeInTheDocument();
  });

  it("shows no total for an operational row (D-078 review)", async () => {
    const operational = Object.fromEntries(
      Object.entries({ ...bookingSummary(), audience: "OPERATIONAL" }).filter(
        ([k]) => k !== "totalPaise",
      ),
    ) as unknown as Parameters<typeof serveList>[0]["items"][number];
    serveList({ items: [operational], page: 1, pageSize: 25, total: 1 });
    renderApp(BOOKINGS_PATH);
    const row = at(rowsOf(await screen.findByRole("table")), 0);
    expect(within(row).getByText("Not shown")).toBeInTheDocument();
    expect(row.textContent ?? "").not.toMatch(/₹/);
  });

  it("pages forward with page 2 and keeps no status filter", async () => {
    const requests: URL[] = [];
    serveList({ items: [bookingSummary()], page: 2, pageSize: 25, total: 26 }, (url) =>
      requests.push(url),
    );
    const user = userEvent.setup();
    renderApp(BOOKINGS_PATH);
    await screen.findByRole("table");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("Page 2 of 2");
    const last = at(requests, requests.length - 1);
    expect(last.searchParams.get("page")).toBe("2");
    expect(last.searchParams.get("pageSize")).toBe("25");
    expect(last.searchParams.has("status")).toBe(false);
  });

  it("filters by status in the request and the URL", async () => {
    const requests: URL[] = [];
    serveList({ items: [], page: 1, pageSize: 25, total: 0 }, (url) => requests.push(url));
    const user = userEvent.setup();
    renderApp(BOOKINGS_PATH);
    await screen.findByText(
      "No bookings yet. A booking is created when a customer accepts an approved quotation.",
    );
    await user.selectOptions(screen.getByLabelText("Status"), "CONFIRMED");
    await screen.findByText("No confirmed bookings.");
    const last = at(requests, requests.length - 1);
    expect(last.searchParams.get("status")).toBe("CONFIRMED");
    expect(window.location.search).toBe("?status=CONFIRMED");
  });

  it("explains an empty filtered list", async () => {
    serveList({ items: [], page: 1, pageSize: 25, total: 0 });
    renderApp(`${BOOKINGS_PATH}?status=CANCELLED`);
    expect(await screen.findByText("No cancelled bookings.")).toBeInTheDocument();
  });

  it("shows an error with a retry for a server failure", async () => {
    server.use(http.get(BOOKINGS_URL, () => problem(500, "INTERNAL_ERROR")));
    renderApp(BOOKINGS_PATH);
    // The query client retries server errors twice before it reports them.
    expect(
      await screen.findByRole("button", { name: "Retry" }, { timeout: 8000 }),
    ).toBeInTheDocument();
  });

  it("is forbidden without bookings.view", async () => {
    serveUserKeys(ALL_QUOTATION_KEYS);
    renderApp(BOOKINGS_PATH);
    expect(
      await screen.findByText("You do not have permission for this action."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});

describe("bookings list: payment status (AC-15, D-095)", () => {
  const STATUS_CASES = [
    { status: "UNPAID", label: "Unpaid" },
    { status: "PARTIALLY_PAID", label: "Partially paid" },
    { status: "PAID", label: "Paid" },
    { status: "REFUNDED", label: "Refunded" },
  ] as const;

  it("has a Payment column header", async () => {
    serveList({ items: [bookingSummary()], page: 1, pageSize: 25, total: 1 });
    renderApp(BOOKINGS_PATH);
    await screen.findByRole("table");
    expect(screen.getByRole("columnheader", { name: "Payment" })).toBeInTheDocument();
  });

  it.each(STATUS_CASES)(
    "shows a $label badge named for screen readers",
    async ({ status, label }) => {
      serveList({
        items: [bookingSummary({ paymentStatus: { status, overdue: false } })],
        page: 1,
        pageSize: 25,
        total: 1,
      });
      renderApp(BOOKINGS_PATH);
      const row = at(rowsOf(await screen.findByRole("table")), 0);
      expect(within(row).getByRole("img", { name: `Payment status: ${label}` })).toHaveTextContent(
        label,
      );
      expect(within(row).queryByRole("img", { name: "Payment overdue" })).not.toBeInTheDocument();
    },
  );

  it("adds an Overdue badge when an instalment is overdue", async () => {
    serveList({
      items: [bookingSummary({ paymentStatus: { status: "PARTIALLY_PAID", overdue: true } })],
      page: 1,
      pageSize: 25,
      total: 1,
    });
    renderApp(BOOKINGS_PATH);
    const row = at(rowsOf(await screen.findByRole("table")), 0);
    expect(within(row).getByRole("img", { name: "Payment overdue" })).toHaveTextContent("Overdue");
    expect(
      within(row).getByRole("img", { name: "Payment status: Partially paid" }),
    ).toBeInTheDocument();
  });

  it("shows the payment badge for an operational row too, with no amount", async () => {
    const operational = Object.fromEntries(
      Object.entries({
        ...bookingSummary({ paymentStatus: { status: "PAID", overdue: false } }),
        audience: "OPERATIONAL",
      }).filter(([k]) => k !== "totalPaise"),
    ) as unknown as Parameters<typeof serveList>[0]["items"][number];
    serveList({ items: [operational], page: 1, pageSize: 25, total: 1 });
    renderApp(BOOKINGS_PATH);
    const row = at(rowsOf(await screen.findByRole("table")), 0);
    expect(within(row).getByRole("img", { name: "Payment status: Paid" })).toBeInTheDocument();
    expect(row.textContent ?? "").not.toMatch(/₹/);
  });
});
