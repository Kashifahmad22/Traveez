import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { customerDetail, CUSTOMER_ONE } from "@/test/customer-fixtures";
import { enquiryDetail, ENQUIRY_ONE } from "@/test/enquiry-fixtures";
import { API, customerDefaultHandlers } from "@/test/msw/customer-handlers";
import { enquiryDefaultHandlers } from "@/test/msw/enquiry-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { ENQUIRIES_URL, serveEnquiry, serveUserWith } from "../enquiry-test-helpers";

registerMswLifecycle();

const CREATE_PATH = `/sales/enquiries/new?customerId=${CUSTOMER_ONE}`;
const EDIT_PATH = `/sales/enquiries/${ENQUIRY_ONE}/edit`;
const CUSTOMER_ARCHIVED_COPY =
  "This customer is archived. Restore the customer before making changes.";

/** Prefilled customer (from a customer page) on the create screen. */
function serveCustomer() {
  server.use(
    http.get(`${API}/customers/${CUSTOMER_ONE}`, () => HttpResponse.json(customerDetail())),
    ...enquiryDefaultHandlers(),
    ...customerDefaultHandlers(),
  );
}

/** Captures the body of the next POST /enquiries and answers with a detail. */
function captureCreate(status = 201) {
  const seen: { body: Record<string, unknown> | undefined } = { body: undefined };
  server.use(
    http.post(ENQUIRIES_URL, async ({ request }) => {
      seen.body = (await request.json()) as Record<string, unknown>;
      return HttpResponse.json(enquiryDetail(), { status });
    }),
  );
  return seen;
}

function fillDates(start: string, end: string) {
  fireEvent.change(screen.getByLabelText("Travel start"), { target: { value: start } });
  fireEvent.change(screen.getByLabelText("Travel end"), { target: { value: end } });
}

describe("enquiry form: travellers", () => {
  it("reveals one age field per child, and removes them when the count drops", async () => {
    serveCustomer();
    const user = userEvent.setup();
    renderApp(CREATE_PATH);
    const children = await screen.findByLabelText("Children");
    await user.clear(children);
    await user.type(children, "2");
    expect(screen.getByLabelText("Age of child 1")).toBeInTheDocument();
    expect(screen.getByLabelText("Age of child 2")).toBeInTheDocument();
    await user.clear(children);
    await user.type(children, "1");
    expect(screen.queryByLabelText("Age of child 2")).toBeNull();
  });

  it("blocks save and marks the child whose age is missing", async () => {
    serveCustomer();
    const created = captureCreate();
    const user = userEvent.setup();
    renderApp(CREATE_PATH);
    await user.type(await screen.findByLabelText("Destinations"), "Goa{Enter}");
    const children = screen.getByLabelText("Children");
    await user.clear(children);
    await user.type(children, "1");
    await user.click(screen.getByRole("button", { name: "Create enquiry" }));
    expect(await screen.findByText("Enter the child's age (0 to 17).")).toBeInTheDocument();
    expect(created.body).toBeUndefined();
  });
});

describe("enquiry form: trip dates and nights", () => {
  it("derives nights from the dates and makes the field read-only", async () => {
    serveCustomer();
    renderApp(CREATE_PATH);
    await screen.findByLabelText("Travel start");
    fillDates("2027-03-10", "2027-03-14");
    const nights = await screen.findByLabelText("Nights");
    await waitFor(() => expect(nights).toHaveValue(4));
    expect(nights).toHaveAttribute("readonly");
    expect(screen.getByText("Worked out from the travel dates.")).toBeInTheDocument();
  });

  it("lets the user type nights when the dates are not both set", async () => {
    serveCustomer();
    renderApp(CREATE_PATH);
    const nights = await screen.findByLabelText("Nights");
    expect(nights).not.toHaveAttribute("readonly");
  });
});

describe("enquiry form: create", () => {
  it("sends the budget as a paise string and the chosen customer", async () => {
    serveCustomer();
    const created = captureCreate();
    const user = userEvent.setup();
    renderApp(CREATE_PATH);
    await user.type(await screen.findByLabelText("Destinations"), "Goa{Enter}");
    await user.type(screen.getByLabelText("Budget (₹)"), "1,25,000");
    await user.click(screen.getByRole("button", { name: "Create enquiry" }));
    await waitFor(() => expect(created.body).toBeDefined());
    expect(created.body).toMatchObject({
      customerId: CUSTOMER_ONE,
      destinations: ["Goa"],
      budgetPaise: "12500000",
      priority: "NORMAL",
      tripType: "DOMESTIC",
    });
  });

  it("shows the prefilled customer read-only, with no customer search", async () => {
    serveCustomer();
    renderApp(CREATE_PATH);
    const section = await screen.findByRole("group", { name: "Customer" });
    expect(within(section).getByText("Meera Kapoor")).toBeInTheDocument();
    expect(within(section).queryByLabelText("Search for the customer")).toBeNull();
  });

  it("asks for at least one destination before anything is sent", async () => {
    serveCustomer();
    const created = captureCreate();
    const user = userEvent.setup();
    renderApp(CREATE_PATH);
    await user.click(await screen.findByRole("button", { name: "Create enquiry" }));
    expect(await screen.findByText("Add at least one destination.")).toBeInTheDocument();
    expect(created.body).toBeUndefined();
  });

  it("shows the owner picker only to holders of enquiries.assign", async () => {
    serveCustomer();
    renderApp(CREATE_PATH);
    expect(await screen.findByText("Owner (defaults to you)")).toBeInTheDocument();
  });

  it("hides the owner picker from users without enquiries.assign", async () => {
    serveCustomer();
    serveUserWith(["enquiries.create", "customers.view"]);
    renderApp(CREATE_PATH);
    await screen.findByLabelText("Travel start");
    expect(screen.queryByText("Owner (defaults to you)")).toBeNull();
  });

  it("shows the customer_archived copy when the server refuses the write", async () => {
    serveCustomer();
    server.use(
      http.post(ENQUIRIES_URL, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "customer_archived", message: "server text" }],
        }),
      ),
    );
    const user = userEvent.setup();
    renderApp(CREATE_PATH);
    await user.type(await screen.findByLabelText("Destinations"), "Goa{Enter}");
    await user.click(screen.getByRole("button", { name: "Create enquiry" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(CUSTOMER_ARCHIVED_COPY);
  });
});

describe("enquiry form: edit", () => {
  it("opens with the saved values and sends only a PATCH with the version it loaded", async () => {
    serveEnquiry([], { version: 3 });
    let patched: Record<string, unknown> | undefined;
    server.use(
      http.patch(`${ENQUIRIES_URL}/${ENQUIRY_ONE}`, async ({ request }) => {
        patched = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(enquiryDetail({ version: 4, requirements: "Quiet room." }));
      }),
    );
    const user = userEvent.setup();
    renderApp(EDIT_PATH);
    const requirements = await screen.findByLabelText("What the customer needs");
    expect(requirements).toHaveValue("Beach resort, late check-out.");
    await user.clear(requirements);
    await user.type(requirements, "Quiet room.");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(patched).toBeDefined());
    expect(patched).toMatchObject({ expectedVersion: 3, requirements: "Quiet room." });
    expect(patched).not.toHaveProperty("customerId");
  });

  it("does not offer the customer picker on edit", async () => {
    serveEnquiry();
    renderApp(EDIT_PATH);
    await screen.findByLabelText("What the customer needs");
    expect(screen.queryByLabelText("Search for the customer")).toBeNull();
    expect(screen.getByText("Meera Kapoor")).toBeInTheDocument();
  });
});
