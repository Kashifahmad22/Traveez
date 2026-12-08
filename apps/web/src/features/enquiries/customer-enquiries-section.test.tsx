import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { CUSTOMER_ONE } from "@/test/customer-fixtures";
import { enquiryPage, enquirySummary, ENQUIRY_TWO } from "@/test/enquiry-fixtures";
import { registerMswLifecycle, server } from "@/test/msw/server";
import {
  openCustomer,
  serveCustomer,
  serveUserWith,
} from "@/features/customers/crm/crm-test-helpers";
import { ENQUIRIES_URL } from "./enquiry-test-helpers";

registerMswLifecycle();

function serveEnquiriesFor(
  total: number,
  seen: { customerId: string | null } = { customerId: null },
) {
  serveCustomer([
    http.get(ENQUIRIES_URL, ({ request }) => {
      seen.customerId = new URL(request.url).searchParams.get("customerId");
      return HttpResponse.json(
        enquiryPage(
          [
            enquirySummary({
              id: ENQUIRY_TWO,
              destinations: ["Goa"],
              travelStart: "2027-03-10",
              travelEnd: "2027-03-14",
              nights: 4,
            }),
          ],
          total,
        ),
      );
    }),
  ]);
  return seen;
}

describe("customer page: enquiries section", () => {
  it("lists the customer's enquiries, each linking to its page", async () => {
    serveEnquiriesFor(1);
    await openCustomer();
    const section = await screen.findByRole("region", { name: "Enquiries" });
    const link = await within(section).findByRole("link", { name: "Goa" });
    expect(link).toHaveAttribute("href", `/sales/enquiries/${ENQUIRY_TWO}`);
    expect(
      within(section).getByText("10 Mar 2027 – 14 Mar 2027 (4 nights)", { exact: false }),
    ).toBeInTheDocument();
  });

  it("asks the server only for this customer's enquiries", async () => {
    const seen = serveEnquiriesFor(1);
    await openCustomer();
    await screen.findByRole("region", { name: "Enquiries" });
    await screen.findByRole("link", { name: "Goa" });
    expect(seen.customerId).toBe(CUSTOMER_ONE);
  });

  it("opens a new enquiry with this customer fixed", async () => {
    serveEnquiriesFor(1);
    await openCustomer();
    const section = await screen.findByRole("region", { name: "Enquiries" });
    expect(within(section).getByRole("link", { name: "New enquiry" })).toHaveAttribute(
      "href",
      `/sales/enquiries/new?customerId=${CUSTOMER_ONE}`,
    );
  });

  it("links to the full list when the server reports more enquiries than the section shows", async () => {
    serveEnquiriesFor(12);
    await openCustomer();
    const section = await screen.findByRole("region", { name: "Enquiries" });
    expect(
      await within(section).findByRole("link", { name: "View all 12 enquiries" }),
    ).toHaveAttribute("href", `/sales/enquiries?customerId=${CUSTOMER_ONE}`);
  });

  it("is hidden from users without enquiries.view", async () => {
    serveUserWith(["customers.view"]);
    server.use(http.get(ENQUIRIES_URL, () => HttpResponse.json(enquiryPage([]))));
    serveCustomer();
    await openCustomer();
    expect(screen.queryByRole("region", { name: "Enquiries" })).toBeNull();
  });
});
