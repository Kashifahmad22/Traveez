import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import { CUSTOMER_ONE, customerDetail } from "@/test/customer-fixtures";
import { enquiryDetail } from "@/test/enquiry-fixtures";
import { API, customerDefaultHandlers } from "@/test/msw/customer-handlers";
import { enquiryDefaultHandlers } from "@/test/msw/enquiry-handlers";
import { recordedRequests, resetRecordedRequests } from "@/test/msw/handlers";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { ENQUIRIES_URL, serveUserWith } from "../enquiry-test-helpers";

registerMswLifecycle();

const CREATE_PATH = `/sales/enquiries/new?customerId=${CUSTOMER_ONE}`;

beforeEach(() => {
  resetRecordedRequests();
});

function serveCustomer() {
  server.use(
    http.get(`${API}/customers/${CUSTOMER_ONE}`, () => HttpResponse.json(customerDetail())),
    ...enquiryDefaultHandlers(),
    ...customerDefaultHandlers(),
  );
}

/** Captures the body of the next POST /enquiries. */
function captureCreate() {
  const seen: { body: Record<string, unknown> | undefined } = { body: undefined };
  server.use(
    http.post(ENQUIRIES_URL, async ({ request }) => {
      seen.body = (await request.json()) as Record<string, unknown>;
      return HttpResponse.json(enquiryDetail(), { status: 201 });
    }),
  );
  return seen;
}

function chips() {
  return screen.getByRole("list", { name: "Destinations chosen" });
}

async function submitWithBudget(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Budget (₹)"), "1,25,000");
  await user.click(screen.getByRole("button", { name: "Create enquiry" }));
}

describe("enquiry form: destination picker", () => {
  it("suggests managed destinations with their path, and a keyboard choice adds the canonical name", async () => {
    serveCustomer();
    const created = captureCreate();
    const user = userEvent.setup();
    renderApp(CREATE_PATH);
    const input = await screen.findByLabelText("Destinations");
    await user.type(input, "go");

    const option = await screen.findByRole("option", { name: /Goa.*Goa, India/ });
    expect(option).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{ArrowDown}{Enter}");

    expect(chips()).toHaveTextContent("Goa");
    expect(input).toHaveValue("");
    await submitWithBudget(user);
    await waitFor(() => expect(created.body).toBeDefined());
    expect(created.body).toMatchObject({ customerId: CUSTOMER_ONE, destinations: ["Goa"] });
  });

  it("keeps free text as typed when Enter is pressed with no suggestion highlighted", async () => {
    serveCustomer();
    const created = captureCreate();
    const user = userEvent.setup();
    renderApp(CREATE_PATH);
    await user.type(await screen.findByLabelText("Destinations"), "Kashmir{Enter}");
    await user.type(screen.getByLabelText("Destinations"), "Ooty");
    await user.click(await screen.findByRole("option", { name: "Add “Ooty”" }));
    expect(chips()).toHaveTextContent("Kashmir");
    expect(chips()).toHaveTextContent("Ooty");
    await submitWithBudget(user);
    await waitFor(() => expect(created.body).toBeDefined());
    expect(created.body).toMatchObject({ destinations: ["Kashmir", "Ooty"] });
  });

  it("removes a chip and refuses a duplicate regardless of case", async () => {
    serveCustomer();
    const user = userEvent.setup();
    renderApp(CREATE_PATH);
    const input = await screen.findByLabelText("Destinations");
    await user.type(input, "Goa{Enter}");
    await user.type(input, "goa{Enter}");
    expect(within(chips()).getAllByRole("listitem")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Remove Goa" }));
    expect(screen.queryByRole("list", { name: "Destinations chosen" })).toBeNull();
  });

  it("offers no suggestions without enquiries.view, and still takes free text", async () => {
    serveUserWith(["enquiries.create", "customers.view"]);
    serveCustomer();
    const created = captureCreate();
    const user = userEvent.setup();
    renderApp(CREATE_PATH);
    const input = await screen.findByLabelText("Destinations");
    await user.type(input, "Go");
    await waitFor(() => expect(input).toHaveValue("Go"));
    // Only the free-text option is offered: no managed suggestions.
    const list = screen.getByRole("listbox", { name: "Destination suggestions" });
    expect(within(list).getAllByRole("option")).toHaveLength(1);
    expect(within(list).getByRole("option", { name: "Add “Go”" })).toBeInTheDocument();
    expect(recordedRequests.some((r) => r.url.includes("/destinations/options"))).toBe(false);
    await user.clear(input);
    await user.type(input, "Goa{Enter}");
    expect(chips()).toHaveTextContent("Goa");
    await submitWithBudget(user);
    await waitFor(() => expect(created.body).toBeDefined());
    expect(created.body).toMatchObject({ destinations: ["Goa"] });
  });

  it("still asks for at least one destination, with the same message", async () => {
    serveCustomer();
    const created = captureCreate();
    const user = userEvent.setup();
    renderApp(CREATE_PATH);
    await screen.findByLabelText("Destinations");
    await submitWithBudget(user);
    expect(await screen.findByText("Add at least one destination.")).toBeInTheDocument();
    expect(created.body).toBeUndefined();
  });

  it("does not offer more than the enquiry limit of 10 places", async () => {
    serveCustomer();
    const user = userEvent.setup();
    renderApp(CREATE_PATH);
    const input = await screen.findByLabelText("Destinations");
    for (let i = 1; i <= 10; i += 1) {
      await user.type(input, `Place ${i}{Enter}`);
    }
    expect(within(chips()).getAllByRole("listitem")).toHaveLength(10);
    expect(input).toBeDisabled();
  });
});

describe("enquiry form: destinations from an existing enquiry", () => {
  it("shows the saved places as chips in the edit form", async () => {
    server.use(
      http.get(`${ENQUIRIES_URL}/:id`, () =>
        HttpResponse.json(enquiryDetail({ destinations: ["Goa", "Ooty"] })),
      ),
      ...enquiryDefaultHandlers(),
      ...customerDefaultHandlers(),
    );
    renderApp(`/sales/enquiries/${enquiryDetail().id}/edit`);
    expect(await screen.findByRole("list", { name: "Destinations chosen" })).toHaveTextContent(
      "Ooty",
    );
    expect(screen.getByRole("button", { name: "Remove Goa" })).toBeInTheDocument();
  });
});
