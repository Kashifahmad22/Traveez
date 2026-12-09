import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { ENQUIRY_ONE } from "@/test/enquiry-fixtures";
import { ITINERARY_ONE, ITINERARY_TWO, itinerarySummary } from "@/test/itinerary-fixtures";
import { ITINERARIES_URL } from "@/test/msw/itinerary-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { QUOTATION_ONE, quotationSummary, quotationDetail } from "@/test/quotation-fixtures";
import {
  openEnquiry,
  serveEnquiry,
  serveUserWith,
} from "@/features/enquiries/enquiry-test-helpers";
import { QUOTATIONS_URL, serveUserKeys } from "../quotation-test-helpers";
import { quotationPath } from "../paths";

registerMswLifecycle();

const NEW_QUOTATION = "01970000-0000-7000-8000-000000007100";

function options() {
  return [
    itinerarySummary({ id: ITINERARY_ONE, optionNo: 1, title: "Goa weekend" }),
    itinerarySummary({ id: ITINERARY_TWO, optionNo: 2, title: "Gokarna beach" }),
  ];
}

/** Enquiry page with one quotation (for option A) and the two itinerary options. */
function serveEnquiryQuotations(
  quotations = [quotationSummary()],
  extra: Parameters<typeof serveEnquiry>[0] = [],
) {
  serveEnquiry(
    [
      ...extra,
      http.get(QUOTATIONS_URL, ({ request }) => {
        const url = new URL(request.url);
        expect(url.searchParams.get("enquiryId")).toBe(ENQUIRY_ONE);
        return HttpResponse.json({ items: quotations });
      }),
      http.get(ITINERARIES_URL, () => HttpResponse.json({ items: options() })),
    ],
    {},
  );
}

describe("enquiry quotations: list", () => {
  it("lists each quotation with its number, option, state badge and grand total", async () => {
    serveEnquiryQuotations();
    await openEnquiry();
    const list = await screen.findByRole("list", { name: "Quotations" });
    expect(within(list).getByRole("link", { name: "Q-2026-0001" })).toHaveAttribute(
      "href",
      quotationPath(QUOTATION_ONE),
    );
    expect(within(list).getByText("Option A – Goa weekend")).toBeInTheDocument();
    expect(within(list).getByText("Approved")).toBeInTheDocument();
    expect(within(list).getByText("₹12,000.00")).toBeInTheDocument();
  });

  it("shows 'Not priced' for a quotation without a total", async () => {
    serveEnquiryQuotations([quotationSummary({ state: "DRAFT", grandTotalPaise: null })]);
    await openEnquiry();
    expect(await screen.findByText("Not priced")).toBeInTheDocument();
  });

  it("offers Create quotation only for active options without one", async () => {
    serveEnquiryQuotations();
    await openEnquiry();
    expect(
      await screen.findByRole("button", { name: "Create quotation for Option B – Gokarna beach" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Create quotation for Option A – Goa weekend" }),
    ).not.toBeInTheDocument();
  });

  it("shows the empty state when there are no quotations", async () => {
    serveEnquiryQuotations([]);
    await openEnquiry();
    expect(await screen.findByText("No quotations yet.")).toBeInTheDocument();
  });

  it("hides the section for a user without quotations.view", async () => {
    serveUserWith(["enquiries.view", "itineraries.view"]);
    serveEnquiryQuotations();
    await openEnquiry();
    expect(screen.queryByRole("heading", { name: "Quotations" })).not.toBeInTheDocument();
  });

  it("does not offer creation without quotations.create", async () => {
    serveUserKeys(["enquiries.view", "quotations.view", "itineraries.view"]);
    serveEnquiryQuotations([]);
    await openEnquiry();
    expect(await screen.findByText("No quotations yet.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Create quotation/ })).not.toBeInTheDocument();
  });

  it("shows the error state with Retry for a failed list", async () => {
    serveEnquiry([http.get(QUOTATIONS_URL, () => problem(500, "INTERNAL_ERROR"))], {});
    await openEnquiry();
    expect(
      await screen.findByRole("button", { name: "Retry" }, { timeout: 8000 }),
    ).toBeInTheDocument();
  });
});

describe("enquiry quotations: create from an option", () => {
  it("posts the itinerary id and opens the new quotation", async () => {
    const user = userEvent.setup();
    serveEnquiryQuotations();
    let body: unknown;
    server.use(
      http.post(QUOTATIONS_URL, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(quotationDetail({ id: NEW_QUOTATION, number: "Q-2026-0002" }), {
          status: 201,
        });
      }),
      http.get(`${QUOTATIONS_URL}/${NEW_QUOTATION}`, () =>
        HttpResponse.json(quotationDetail({ id: NEW_QUOTATION, number: "Q-2026-0002" })),
      ),
    );
    await openEnquiry();
    await user.click(
      await screen.findByRole("button", { name: "Create quotation for Option B – Gokarna beach" }),
    );
    await waitFor(() => expect(body).toEqual({ itineraryId: ITINERARY_TWO }));
    await waitFor(() => expect(window.location.pathname).toBe(quotationPath(NEW_QUOTATION)));
  });

  it("explains a 422 quotation_exists in plain words", async () => {
    const user = userEvent.setup();
    serveEnquiryQuotations();
    server.use(
      http.post(QUOTATIONS_URL, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "quotation_exists", message: "x" }],
        }),
      ),
    );
    await openEnquiry();
    await user.click(
      await screen.findByRole("button", { name: "Create quotation for Option B – Gokarna beach" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This option already has a quotation.",
    );
  });
});
