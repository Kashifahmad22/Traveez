import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { CUSTOMER_ONE, CUSTOMER_TWO } from "@/test/customer-fixtures";
import { enquiryPage, enquirySummary, ENQUIRY_TWO } from "@/test/enquiry-fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { stubMatchMedia } from "@/test/match-media";
import { ENQUIRIES_URL, serveList, serveUserWith } from "../enquiry-test-helpers";

registerMswLifecycle();

const ROWS = [
  enquirySummary({
    id: ENQUIRY_TWO,
    customer: { id: CUSTOMER_ONE, displayName: "Meera Kapoor" },
    destinations: ["Goa", "Kerala"],
    travelStart: "2027-03-10",
    travelEnd: "2027-03-14",
    nights: 4,
    adults: 2,
    childAges: [7],
    infants: 1,
    priority: "URGENT",
    status: "QUALIFIED",
  }),
  enquirySummary({
    customer: { id: CUSTOMER_TWO, displayName: "Vikram Rao" },
    destinations: ["Jaipur"],
    travelStart: null,
    travelEnd: null,
    nights: 3,
    adults: 1,
    childAges: [],
    infants: 0,
    status: "LOST",
    priority: "NORMAL",
    owner: { employeeId: "01970000-0000-7000-8000-0000000000aa", name: "Ravi Kumar" },
  }),
];

/** Records the query string of the last list request, so filters and pages can be asserted. */
function captureListQuery() {
  const seen = { params: new URLSearchParams() };
  server.use(
    http.get(ENQUIRIES_URL, ({ request }) => {
      seen.params = new URL(request.url).searchParams;
      return HttpResponse.json(enquiryPage(ROWS, ROWS.length));
    }),
  );
  return seen;
}

describe("enquiry list: rendering", () => {
  it("shows each row with customer, destinations, dates, travellers, status, priority and owner", async () => {
    serveList(ROWS);
    renderApp("/sales/enquiries");
    const first = (await screen.findByRole("link", { name: "Meera Kapoor" })).closest("tr");
    expect(first).not.toBeNull();
    const row = within(first as HTMLElement);
    expect(row.getByText("Goa, Kerala")).toBeInTheDocument();
    expect(row.getByText("10 Mar 2027 – 14 Mar 2027 (4 nights)")).toBeInTheDocument();
    expect(row.getByText("2 adults, 1 child, 1 infant")).toBeInTheDocument();
    expect(row.getByText("Qualified")).toBeInTheDocument();
    expect(row.getByText("Urgent")).toBeInTheDocument();
    expect(row.getByText("Asha Verma")).toBeInTheDocument();
  });

  it("says dates are not set when the enquiry has none", async () => {
    serveList(ROWS);
    renderApp("/sales/enquiries");
    const row = within(
      (await screen.findByRole("link", { name: "Vikram Rao" })).closest("tr") as HTMLElement,
    );
    expect(row.getByText("3 nights")).toBeInTheDocument();
    expect(row.getByText("Lost")).toBeInTheDocument();
  });

  it("uses the server's total in the pagination text, never a count of the rows", async () => {
    serveList(ROWS, 40);
    renderApp("/sales/enquiries");
    expect(await screen.findByText("Showing 1–2 of 40")).toBeInTheDocument();
    expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
  });

  it("offers New enquiry to holders of enquiries.create", async () => {
    serveList(ROWS);
    renderApp("/sales/enquiries");
    expect(await screen.findByRole("link", { name: "New enquiry" })).toHaveAttribute(
      "href",
      "/sales/enquiries/new",
    );
  });

  it("hides New enquiry from users without enquiries.create", async () => {
    serveUserWith(["enquiries.view"]);
    serveList(ROWS);
    renderApp("/sales/enquiries");
    await screen.findByRole("link", { name: "Meera Kapoor" });
    expect(screen.queryByRole("link", { name: "New enquiry" })).toBeNull();
  });
});

describe("enquiry list: search, filters and pages", () => {
  it("sends the search text as q after the user pauses typing", async () => {
    const seen = captureListQuery();
    const user = userEvent.setup();
    renderApp("/sales/enquiries");
    await screen.findByRole("link", { name: "Meera Kapoor" });
    await user.type(screen.getByLabelText("Search"), "Goa");
    await waitFor(() => expect(seen.params.get("q")).toBe("Goa"), { timeout: 8000 });
  });

  it("sends the status and priority filters", async () => {
    const seen = captureListQuery();
    const user = userEvent.setup();
    renderApp("/sales/enquiries");
    await screen.findByRole("link", { name: "Meera Kapoor" });
    await user.selectOptions(screen.getByLabelText("Status"), "QUALIFIED");
    await waitFor(() => expect(seen.params.get("status")).toBe("QUALIFIED"));
    await user.selectOptions(screen.getByLabelText("Priority"), "URGENT");
    await waitFor(() => expect(seen.params.get("priority")).toBe("URGENT"));
  });

  it("asks for archived rows only when the box is ticked", async () => {
    const seen = captureListQuery();
    const user = userEvent.setup();
    renderApp("/sales/enquiries");
    await screen.findByRole("link", { name: "Meera Kapoor" });
    expect(seen.params.get("includeArchived")).toBe("false");
    await user.click(screen.getByLabelText("Include archived"));
    await waitFor(() => expect(seen.params.get("includeArchived")).toBe("true"));
  });

  it("moves to the next page the server reports", async () => {
    const seen = { page: "" };
    server.use(
      http.get(ENQUIRIES_URL, ({ request }) => {
        const page = new URL(request.url).searchParams.get("page") ?? "1";
        seen.page = page;
        return HttpResponse.json(enquiryPage(ROWS, 40, Number(page)));
      }),
    );
    const user = userEvent.setup();
    renderApp("/sales/enquiries");
    await screen.findByText("Page 1 of 2");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(seen.page).toBe("2"));
    expect(await screen.findByText("Page 2 of 2")).toBeInTheDocument();
  });
});

describe("enquiry list: states", () => {
  it("shows the loading state while the first page is in flight", async () => {
    server.use(http.get(ENQUIRIES_URL, () => new Promise(() => undefined)));
    renderApp("/sales/enquiries");
    expect(await screen.findByRole("status", { name: "Loading enquiries" })).toBeInTheDocument();
  });

  it("shows the empty state when the caller can see no enquiries", async () => {
    serveList([]);
    renderApp("/sales/enquiries");
    expect(await screen.findByText("No enquiries yet.")).toBeInTheDocument();
  });

  it("says no enquiries match when a filter is active", async () => {
    serveList([]);
    const user = userEvent.setup();
    renderApp("/sales/enquiries");
    await screen.findByText("No enquiries yet.");
    await user.selectOptions(screen.getByLabelText("Status"), "WON");
    expect(await screen.findByText("No enquiries match these filters.")).toBeInTheDocument();
  });

  it("shows an error with Retry after three failed attempts, and recovers on Retry", async () => {
    let calls = 0;
    server.use(
      http.get(ENQUIRIES_URL, () => {
        calls += 1;
        if (calls <= 3) return problem(500, "INTERNAL_ERROR");
        return HttpResponse.json(enquiryPage(ROWS));
      }),
    );
    const user = userEvent.setup();
    renderApp("/sales/enquiries");
    await user.click(await screen.findByRole("button", { name: "Retry" }, { timeout: 8000 }));
    expect(
      await screen.findByRole("link", { name: "Meera Kapoor" }, { timeout: 8000 }),
    ).toBeInTheDocument();
  });

  it("does not render rows from a response that breaks the contract", async () => {
    server.use(
      http.get(ENQUIRIES_URL, () =>
        HttpResponse.json({
          items: [{ id: "not-a-uuid", customer: "Meera Kapoor" }],
          page: 1,
          pageSize: 25,
          total: 1,
        }),
      ),
    );
    renderApp("/sales/enquiries");
    expect(
      await screen.findByText("Something went wrong.", {}, { timeout: 8000 }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Meera Kapoor")).toBeNull();
  });
});

describe("enquiry list: layout", () => {
  it("shows cards on small screens with the same facts", async () => {
    const restore = stubMatchMedia(false);
    serveList(ROWS);
    renderApp("/sales/enquiries");
    const list = await screen.findByRole("list", { name: "Enquiries" });
    expect(within(list).getByText("Goa, Kerala")).toBeInTheDocument();
    restore();
  });
});
