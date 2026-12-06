import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import {
  customerSummary,
  customerPage,
  CUSTOMER_ONE,
  CUSTOMER_TWO,
} from "@/test/customer-fixtures";
import { makeGrantedUser } from "@/test/fixtures";
import { customerDefaultHandlers, API } from "@/test/msw/customer-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { stubMatchMedia } from "@/test/match-media";

registerMswLifecycle();

const TWO_ROWS = [
  customerSummary({ id: CUSTOMER_ONE, displayName: "Meera Kapoor" }),
  customerSummary({ id: CUSTOMER_TWO, displayName: "Vikram Rao", city: null, archived: true }),
];

describe("customer list", () => {
  it("shows the loading state while the first page is in flight", async () => {
    server.use(...customerDefaultHandlers());
    server.use(http.get(`${API}/customers`, () => new Promise(() => undefined)));
    renderApp("/sales/customers");
    expect(await screen.findByRole("status", { name: "Loading customers" })).toBeInTheDocument();
  });

  it("shows the empty state when the caller can see no customers", async () => {
    server.use(...customerDefaultHandlers());
    renderApp("/sales/customers");
    expect(await screen.findByText("No customers yet.")).toBeInTheDocument();
  });

  it("says no customers match when filters are active", async () => {
    server.use(...customerDefaultHandlers());
    renderApp("/sales/customers?q=zzz");
    expect(await screen.findByText("No customers match these filters.")).toBeInTheDocument();
  });

  it("shows the forbidden state for a 403", async () => {
    server.use(...customerDefaultHandlers());
    server.use(
      http.get(`${API}/customers`, () =>
        problem(403, "FORBIDDEN", { requiredPermission: "customers.view" }),
      ),
    );
    renderApp("/sales/customers");
    expect(
      await screen.findByText("You do not have permission for this action."),
    ).toBeInTheDocument();
  });

  it("shows the error state with retry for a server failure", async () => {
    server.use(...customerDefaultHandlers());
    server.use(http.get(`${API}/customers`, () => problem(500, "INTERNAL_ERROR")));
    renderApp("/sales/customers");
    expect(await screen.findByRole("alert", {}, { timeout: 8000 })).toHaveTextContent(
      "Something went wrong.",
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  }, 15000);

  it("renders rows and shows the server's total, not a count of the rows on screen", async () => {
    server.use(...customerDefaultHandlers());
    server.use(http.get(`${API}/customers`, () => HttpResponse.json(customerPage(TWO_ROWS, 57))));
    renderApp("/sales/customers");
    const table = await screen.findByRole("table", { name: "Customers" });
    expect(within(table).getByRole("link", { name: "Meera Kapoor" })).toHaveAttribute(
      "href",
      `/sales/customers/${CUSTOMER_ONE}`,
    );
    expect(within(table).getByText("Archived")).toBeInTheDocument();
    expect(screen.getByText("Showing 1–2 of 57")).toBeInTheDocument();
  });

  it("sends the filters, archived flag and sort the user picked", async () => {
    const seen: string[] = [];
    server.use(...customerDefaultHandlers());
    server.use(
      http.get(`${API}/customers`, ({ request }) => {
        seen.push(new URL(request.url).search);
        return HttpResponse.json(customerPage(TWO_ROWS, 2));
      }),
    );
    const user = userEvent.setup();
    renderApp("/sales/customers");
    await screen.findByRole("table", { name: "Customers" });
    await user.selectOptions(screen.getByLabelText("Type"), "CORPORATE");
    await user.click(screen.getByLabelText("Include archived"));
    await user.selectOptions(screen.getByLabelText("Sort by"), "displayName");
    await waitFor(() => expect(seen.some((s) => s.includes("sort=displayName"))).toBe(true));
    const last = seen[seen.length - 1] ?? "";
    expect(last).toContain("type=CORPORATE");
    expect(last).toContain("includeArchived=true");
  });

  it("uses cards on a narrow screen with the same data", async () => {
    const restore = stubMatchMedia(false);
    try {
      server.use(...customerDefaultHandlers());
      server.use(http.get(`${API}/customers`, () => HttpResponse.json(customerPage(TWO_ROWS, 2))));
      renderApp("/sales/customers");
      const cards = await screen.findByRole("list", { name: "Customers" });
      expect(within(cards).getByRole("link", { name: "Vikram Rao" })).toBeInTheDocument();
      expect(screen.queryByRole("table", { name: "Customers" })).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("offers New customer only with customers.create", async () => {
    server.use(...customerDefaultHandlers());
    server.use(http.get(`${API}/me`, () => HttpResponse.json(makeGrantedUser(["customers.view"]))));
    renderApp("/sales/customers");
    await screen.findByText("No customers yet.");
    expect(screen.queryByRole("link", { name: "New customer" })).not.toBeInTheDocument();
  });

  it("offers New customer to a user with customers.create", async () => {
    server.use(...customerDefaultHandlers());
    server.use(
      http.get(`${API}/me`, () =>
        HttpResponse.json(makeGrantedUser(["customers.view", "customers.create"])),
      ),
    );
    renderApp("/sales/customers");
    expect(await screen.findByRole("link", { name: "New customer" })).toHaveAttribute(
      "href",
      "/sales/customers/new",
    );
  });
});
