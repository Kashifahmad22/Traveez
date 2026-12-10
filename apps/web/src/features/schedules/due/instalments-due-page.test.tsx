import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { describe, expect, it } from "vitest";
import { renderApp } from "@/test/render-app";
import { DUE_BOOKING_TWO, dueItem, duePage } from "@/test/schedule-fixtures";
import { BOOKING_ONE } from "@/test/booking-fixtures";
import { problem } from "@/test/msw/problems";
import { recordedRequests } from "@/test/msw/handlers";
import { registerMswLifecycle } from "@/test/msw/server";
import { DUE_URL, serveDue, serveUser } from "../schedule-test-helpers";
import { server } from "@/test/msw/server";
import { canSee } from "@/app/shell/access";
import { allNavItems } from "@/app/shell/nav-config";
import { makeGrantedUser } from "@/test/fixtures";

registerMswLifecycle();

const KEYS = ["finance.view"];
const SENSITIVE = ["sensitive.customer_payments"];
const PAGE = "/finance/instalments";

async function openDue(keys = KEYS, sensitive = SENSITIVE) {
  serveUser(keys, sensitive);
  renderApp(PAGE);
  return screen.findByRole("heading", { level: 1, name: "Due and overdue instalments" });
}

/** Renders the page without waiting for its heading (for the gated, forbidden case). */
function renderDue(keys = KEYS, sensitive = SENSITIVE) {
  serveUser(keys, sensitive);
  renderApp(PAGE);
}

describe("due and overdue instalments: visibility", () => {
  it("is hidden without sensitive.customer_payments: the 403 state, and no due request", async () => {
    serveDue(() => duePage());
    renderDue(KEYS, []);
    expect(
      await screen.findByText("You do not have permission for this action."),
    ).toBeInTheDocument();
    expect(recordedRequests.some((r) => r.url.includes("/finance/instalments/due"))).toBe(false);
  });

  it("is hidden without finance.view", async () => {
    serveDue(() => duePage());
    renderDue(["customers.view"], SENSITIVE);
    expect(
      await screen.findByText("You do not have permission for this action."),
    ).toBeInTheDocument();
    expect(recordedRequests.some((r) => r.url.includes("/finance/instalments/due"))).toBe(false);
  });

  it("the nav item needs finance.view and sensitive.customer_payments (same gate as the route)", () => {
    const item = allNavItems().find((i) => i.to === "/finance/instalments");
    if (!item) throw new Error("the due list has no nav item");
    expect(item.label).toBe("Due & overdue");
    expect(
      canSee(makeGrantedUser(KEYS, { sensitive: ["sensitive.customer_payments"] }), item.requires),
    ).toBe(true);
    expect(canSee(makeGrantedUser(KEYS, { sensitive: [] }), item.requires)).toBe(false);
  });
});

describe("due and overdue instalments: the list", () => {
  it("shows overdue rows with a link to the booking, customer, instalment, remaining and days overdue", async () => {
    serveDue(() => duePage([dueItem()]));
    await openDue();
    const link = await screen.findByRole("link", { name: "B-2026-0001" });
    expect(link).toHaveAttribute("href", `/trips/bookings/${BOOKING_ONE}`);
    const row = link.closest("tr") as HTMLElement;
    expect(within(row).getByText("Meera Iyer")).toBeInTheDocument();
    expect(within(row).getByText("2. Second")).toBeInTheDocument();
    expect(within(row).getByText("₹2,000.00")).toBeInTheDocument();
    expect(within(row).getByText("08 Dec 2026")).toBeInTheDocument();
    expect(within(row).getByText("2")).toBeInTheDocument();
    expect(within(row).getByText("Partially paid")).toBeInTheDocument();
    expect(screen.getByText("As of today, 10 Dec 2026 (IST).")).toBeInTheDocument();
    expect(
      recordedRequests.some(
        (r) => r.url.includes("filter=overdue") && r.url.includes("withinDays=7"),
      ),
    ).toBe(true);
  });

  it("the upcoming tab requests upcoming with withinDays, and changing the window refetches", async () => {
    const urls: URL[] = [];
    const upcoming = duePage([
      dueItem({
        daysOverdue: 0,
        dueDate: "2026-12-15",
        state: "UNPAID",
        label: "Final",
        seq: 3,
        remainingPaise: "300000",
        amountPaise: "300000",
      }),
    ]);
    serveDue((url) => {
      urls.push(url);
      return url.searchParams.get("filter") === "upcoming" &&
        url.searchParams.get("withinDays") === "7"
        ? upcoming
        : url.searchParams.get("withinDays") === "30"
          ? duePage([])
          : duePage([dueItem()]);
    });
    const user = userEvent.setup();
    await openDue();
    await screen.findByRole("link", { name: "B-2026-0001" });
    await user.click(screen.getByRole("tab", { name: "Upcoming" }));
    expect(await screen.findByText("Not yet due")).toBeInTheDocument();
    expect(urls.at(-1)?.searchParams.get("filter")).toBe("upcoming");
    expect(urls.at(-1)?.searchParams.get("withinDays")).toBe("7");
    await user.selectOptions(screen.getByLabelText("Due within"), "30");
    await waitFor(() => expect(urls.at(-1)?.searchParams.get("withinDays")).toBe("30"));
    expect(await screen.findByText("No instalments due in the next 30 days.")).toBeInTheDocument();
  });

  it("hides the window choice on the overdue tab", async () => {
    serveDue(() => duePage());
    await openDue();
    await screen.findByRole("link", { name: "B-2026-0001" });
    expect(screen.queryByLabelText("Due within")).not.toBeInTheDocument();
  });

  it("loads the next page with the cursor and appends the rows", async () => {
    const urls: URL[] = [];
    serveDue((url) => {
      urls.push(url);
      return url.searchParams.get("cursor") === "cursor-2"
        ? duePage(
            [
              dueItem({
                bookingId: DUE_BOOKING_TWO,
                bookingNumber: "B-2026-0002",
                customerName: "Ravi Menon",
              }),
            ],
            null,
          )
        : duePage([dueItem()], "cursor-2");
    });
    const user = userEvent.setup();
    await openDue();
    await screen.findByRole("link", { name: "B-2026-0001" });
    await user.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByRole("link", { name: "B-2026-0002" })).toBeInTheDocument();
    expect(urls.at(-1)?.searchParams.get("cursor")).toBe("cursor-2");
    expect(screen.getByRole("link", { name: "B-2026-0001" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("shows the overdue empty state", async () => {
    serveDue(() => duePage([]));
    await openDue();
    expect(await screen.findByText("No overdue instalments.")).toBeInTheDocument();
  });

  it("shows the error state with Retry when the list fails, and no rows", async () => {
    server.use(http.get(DUE_URL, () => problem(400, "VALIDATION_FAILED")));
    await openDue();
    expect(await screen.findByRole("button", { name: /retry/i })).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows the forbidden state when the server refuses the list", async () => {
    server.use(
      http.get(DUE_URL, () => problem(403, "FORBIDDEN", { requiredPermission: "finance.view" })),
    );
    await openDue();
    expect(
      await screen.findByText("You do not have permission for this action."),
    ).toBeInTheDocument();
  });

  it("shows no money figure other than the server's remaining amount", async () => {
    serveDue(() => duePage([dueItem()]));
    await openDue();
    await screen.findByRole("link", { name: "B-2026-0001" });
    // The instalment's own amount (as sent) and the remaining amount (as sent). Nothing else is computed.
    const money = screen.getAllByText(/₹/).map((el) => el.textContent);
    expect(money).toEqual(["of ₹5,000.00", "₹2,000.00"]);
  });
});
