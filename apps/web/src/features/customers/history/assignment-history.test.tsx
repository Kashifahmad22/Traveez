import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { ownerChangeHistory } from "@/test/crm-management-fixtures";
import { CUSTOMER_ONE, customerDetail } from "@/test/customer-fixtures";
import { ENQUIRY_ONE } from "@/test/enquiry-fixtures";
import { makeGrantedUser } from "@/test/fixtures";
import { API, customerDefaultHandlers } from "@/test/msw/customer-handlers";
import { enquiryDefaultHandlers } from "@/test/msw/enquiry-handlers";
import { problem } from "@/test/msw/problems";
import { recordedRequests } from "@/test/msw/handlers";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { FORBIDDEN_MESSAGE } from "@/components/states/forbidden-state";
import {
  serveEnquiry,
  serveUserWith,
  DETAIL_PATH as ENQUIRY_PATH,
} from "../../enquiries/enquiry-test-helpers";
import { QUOTATIONS_URL } from "@/features/quotations/quotation-test-helpers";

registerMswLifecycle();

const CUSTOMER_PATH = `/sales/customers/${CUSTOMER_ONE}`;
const CUSTOMER_HISTORY = `${API}/customers/${CUSTOMER_ONE}/assignment-history`;
const ENQUIRY_HISTORY = `${API}/enquiries/${ENQUIRY_ONE}/assignment-history`;

function serveCustomer(history: Parameters<typeof http.get>[1] | undefined) {
  server.use(
    http.get(`${API}/customers/${CUSTOMER_ONE}`, () => HttpResponse.json(customerDetail())),
    ...(history ? [http.get(CUSTOMER_HISTORY, history)] : []),
    ...customerDefaultHandlers(),
    ...enquiryDefaultHandlers(),
  );
}

describe("customer assignment history", () => {
  it("lists owner periods with the employee, from, to, changed by and reason", async () => {
    serveCustomer(() => HttpResponse.json(ownerChangeHistory()));
    renderApp(CUSTOMER_PATH);

    const section = await screen.findByRole("region", { name: "Assignment history" });
    const table = await within(section).findByRole("table", { name: "Assignment history" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);

    const current = within(rows[0] as HTMLElement);
    expect(current.getByText("Owner")).toBeInTheDocument();
    expect(current.getByText("Riya Sharma")).toBeInTheDocument();
    expect(current.getByText("Current")).toBeInTheDocument();
    expect(current.getByText("Asha Verma")).toBeInTheDocument();
    expect(current.getByText("Handed over before the Goa trip.")).toBeInTheDocument();

    const earlier = within(rows[1] as HTMLElement);
    expect(earlier.getByText("System")).toBeInTheDocument();
    expect(earlier.getByText("—")).toBeInTheDocument();
  });

  it("shows shared-access periods with their role", async () => {
    serveCustomer(() =>
      HttpResponse.json({
        items: [
          {
            kind: "ASSIGNMENT",
            role: "SECONDARY",
            employee: { employeeId: "01970000-0000-7000-8000-0000000000aa", name: "Dev Mehta" },
            from: "2026-12-02T09:00:00.000Z",
            to: null,
            changedBy: null,
            reason: null,
          },
        ],
      }),
    );
    renderApp(CUSTOMER_PATH);
    const section = await screen.findByRole("region", { name: "Assignment history" });
    expect(await within(section).findByText("Shared access (secondary)")).toBeInTheDocument();
    expect(within(section).getByText("Dev Mehta")).toBeInTheDocument();
  });

  it("says so when there is no history yet", async () => {
    serveCustomer(undefined);
    renderApp(CUSTOMER_PATH);
    expect(await screen.findByText("No assignment history yet.")).toBeInTheDocument();
  });

  it("shows the error state with retry when the history cannot be loaded", async () => {
    serveCustomer(() => problem(500, "INTERNAL_ERROR"));
    renderApp(CUSTOMER_PATH);
    // The client retries server errors twice before it gives up.
    expect(
      await screen.findByRole("button", { name: "Retry" }, { timeout: 8000 }),
    ).toBeInTheDocument();
  });

  it("does not show the page or request the history without customers.view", async () => {
    server.use(http.get(`${API}/me`, () => HttpResponse.json(makeGrantedUser(["customers.edit"]))));
    serveCustomer(() => HttpResponse.json(ownerChangeHistory()));
    renderApp(CUSTOMER_PATH);
    expect(await screen.findByText(FORBIDDEN_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Assignment history" })).toBeNull();
    expect(recordedRequests.some((r) => r.url.includes("/assignment-history"))).toBe(false);
  });

  it("requests the history of the customer on the page", async () => {
    const urls: string[] = [];
    serveCustomer(({ request }) => {
      urls.push(new URL(request.url).pathname);
      return HttpResponse.json(ownerChangeHistory());
    });
    renderApp(CUSTOMER_PATH);
    await screen.findByRole("region", { name: "Assignment history" });
    await screen.findByRole("table", { name: "Assignment history" });
    expect(urls).toEqual([`/api/v1/customers/${CUSTOMER_ONE}/assignment-history`]);
  });
});

describe("enquiry assignment history", () => {
  it("shows the enquiry's owner periods on the enquiry page", async () => {
    serveEnquiry([
      http.get(ENQUIRY_HISTORY, () => HttpResponse.json(ownerChangeHistory())),
      http.get(QUOTATIONS_URL, () => HttpResponse.json({ items: [] })),
    ]);
    renderApp(ENQUIRY_PATH);
    await screen.findByRole("heading", { level: 1, name: "Enquiry for Meera Kapoor" });
    const section = await screen.findByRole("region", { name: "Assignment history" });
    expect(within(section).getByText("Riya Sharma")).toBeInTheDocument();
    expect(within(section).getByText("System")).toBeInTheDocument();
  });

  it("shows the empty state when the enquiry has no history", async () => {
    serveEnquiry([http.get(QUOTATIONS_URL, () => HttpResponse.json({ items: [] }))]);
    renderApp(ENQUIRY_PATH);
    expect(await screen.findByText("No assignment history yet.")).toBeInTheDocument();
  });

  it("does not show the page or request the history without enquiries.view", async () => {
    serveUserWith(["enquiries.edit"]);
    serveEnquiry([
      http.get(ENQUIRY_HISTORY, () => HttpResponse.json(ownerChangeHistory())),
      http.get(QUOTATIONS_URL, () => HttpResponse.json({ items: [] })),
    ]);
    renderApp(ENQUIRY_PATH);
    expect(await screen.findByText(FORBIDDEN_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Assignment history" })).toBeNull();
    expect(recordedRequests.some((r) => r.url.includes("/assignment-history"))).toBe(false);
  });
});
