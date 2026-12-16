import { configure, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse, type HttpHandler } from "msw";
import { describe, expect, it } from "vitest";
import { makeGrantedUser } from "@/test/fixtures";
import { HOTEL_ID } from "@/test/catalog-fixtures";
import { CONTRACT_ID, RATE_ID, ROOM_ID, hotelRate } from "@/test/hotel-rates-fixtures";
import { catalogHandlers } from "@/test/msw/catalog-handlers";
import { recordedRequests } from "@/test/msw/handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { CATALOG_VERSION_CONFLICT_MESSAGE } from "../messages";

configure({ asyncUtilTimeout: 5000 });
registerMswLifecycle();

const ME = "/api/v1/me";
const RATES_PATH = `/api/v1/hotels/${HOTEL_ID}/rates`;
const DETAIL_RATES = `/catalog/hotel-properties/${HOTEL_ID}?tab=rates`;
const RATE_PREFIX = `/api/v1/hotel-rates/${RATE_ID}`;

/** Test overrides go first: server.use prepends, so the defaults are registered before them. */
function asRatesUser(overrides: HttpHandler[] = []) {
  server.use(
    ...overrides,
    ...catalogHandlers(),
    http.get(ME, () =>
      HttpResponse.json(
        makeGrantedUser(["hotels.view", "hotels.edit"], {
          sensitive: ["sensitive.hotel_rates"] as never,
        }),
      ),
    ),
  );
}

describe("rates tab: add, revise, retire and history", () => {
  it("adds a weekend rate: the Weekends shortcut sends days [6,7] and blank optionals go as null", async () => {
    let body: Record<string, unknown> | undefined;
    asRatesUser([
      http.post(RATES_PATH, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(hotelRate({ id: "01970000-0000-7000-8000-00000000aaaa" }), {
          status: 201,
        });
      }),
    ]);
    renderApp(DETAIL_RATES);

    await userEvent.click(await screen.findByRole("button", { name: "Add rate" }));
    const dialog = await screen.findByRole("dialog", { name: "Add rate" });
    await userEvent.selectOptions(within(dialog).getByLabelText(/Room category/), ROOM_ID);
    await userEvent.type(within(dialog).getByLabelText(/Season name/), "Festive season");
    await userEvent.click(within(dialog).getByRole("button", { name: "Weekends" }));
    await userEvent.type(within(dialog).getByLabelText(/Single occupancy/), "15,000");
    await userEvent.type(within(dialog).getByLabelText(/Double occupancy/), "18000.50");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add rate" }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body).toMatchObject({
      roomCategoryId: ROOM_ID,
      mealPlan: "EP",
      seasonName: "Festive season",
      days: [6, 7],
      currency: "INR",
      singleMinor: "1500000",
      doubleMinor: "1800050",
      extraAdultMinor: null,
      childWithBedMinor: null,
      childNoBedMinor: null,
      taxInclusive: false,
      contractId: null,
    });
  });

  it("revises a rate: sends expectedVersion, the reason and the whole new rate", async () => {
    let body: Record<string, unknown> | undefined;
    asRatesUser([
      http.get(RATES_PATH, () => HttpResponse.json({ items: [hotelRate()] })),
      http.post(`${RATE_PREFIX}/revise`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          hotelRate({ id: "01970000-0000-7000-8000-00000000bbbb", version: 1 }),
          { status: 201 },
        );
      }),
    ]);
    renderApp(DETAIL_RATES);
    await userEvent.click(await screen.findByRole("button", { name: "Revise Peak season" }));
    const dialog = await screen.findByRole("dialog", { name: "Revise rate for Deluxe Sea View" });
    expect(within(dialog).getByLabelText(/Single occupancy/)).toHaveValue("15000.00");
    await userEvent.type(
      within(dialog).getByLabelText(/Reason for the change/),
      "Hotel sent a new card",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Save revision" }));

    expect(await screen.findByText(/Rate revised/)).toBeVisible();
    expect(body).toEqual({
      expectedVersion: 1,
      reason: "Hotel sent a new card",
      rate: {
        roomCategoryId: ROOM_ID,
        mealPlan: "CP",
        seasonName: "Peak season",
        validFrom: "2026-12-01",
        validTo: "2027-01-31",
        days: [6, 7],
        currency: "INR",
        singleMinor: "1500000",
        doubleMinor: "1800000",
        extraAdultMinor: null,
        childWithBedMinor: "50000",
        childNoBedMinor: null,
        taxInclusive: false,
        contractId: CONTRACT_ID,
      },
    });
  });

  it("asks for a revision reason of at least five characters before sending", async () => {
    let posted = false;
    asRatesUser([
      http.get(RATES_PATH, () => HttpResponse.json({ items: [hotelRate()] })),
      http.post(`${RATE_PREFIX}/revise`, () => {
        posted = true;
        return HttpResponse.json(hotelRate(), { status: 201 });
      }),
    ]);
    renderApp(DETAIL_RATES);

    await userEvent.click(await screen.findByRole("button", { name: "Revise Peak season" }));
    const dialog = await screen.findByRole("dialog", { name: "Revise rate for Deluxe Sea View" });
    await userEvent.type(within(dialog).getByLabelText(/Reason for the change/), "no");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save revision" }));

    expect(await within(dialog).findByText(/Give the reason for the change/)).toBeVisible();
    expect(posted).toBe(false);
  });

  it("maps a rate_overlap refusal to its message and keeps the dialog open", async () => {
    asRatesUser([
      http.get(RATES_PATH, () => HttpResponse.json({ items: [hotelRate()] })),
      http.post(`${RATE_PREFIX}/revise`, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "rate", code: "rate_overlap", message: "overlap" }],
        }),
      ),
    ]);
    renderApp(DETAIL_RATES);

    await userEvent.click(await screen.findByRole("button", { name: "Revise Peak season" }));
    const dialog = await screen.findByRole("dialog", { name: "Revise rate for Deluxe Sea View" });
    await userEvent.type(
      within(dialog).getByLabelText(/Reason for the change/),
      "Hotel sent a new card",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Save revision" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      /overlaps another active rate/,
    );
  });

  it("shows the reload prompt on a 409 version conflict", async () => {
    asRatesUser([
      http.get(RATES_PATH, () => HttpResponse.json({ items: [hotelRate()] })),
      http.post(`${RATE_PREFIX}/revise`, () => problem(409, "VERSION_CONFLICT")),
    ]);
    renderApp(DETAIL_RATES);

    await userEvent.click(await screen.findByRole("button", { name: "Revise Peak season" }));
    const dialog = await screen.findByRole("dialog", { name: "Revise rate for Deluxe Sea View" });
    await userEvent.type(
      within(dialog).getByLabelText(/Reason for the change/),
      "Hotel sent a new card",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Save revision" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      CATALOG_VERSION_CONFLICT_MESSAGE,
    );
  });

  it("shows the chain oldest first, with each row's status", async () => {
    asRatesUser([
      http.get(RATES_PATH, () => HttpResponse.json({ items: [hotelRate()] })),
      http.get(`${RATE_PREFIX}/history`, () =>
        HttpResponse.json({
          items: [
            hotelRate({
              id: "01970000-0000-7000-8000-000000000001",
              status: "SUPERSEDED",
              version: 1,
              endReason: "Card updated",
            }),
            hotelRate({ id: RATE_ID, status: "ACTIVE", version: 1 }),
          ],
        }),
      ),
    ]);
    renderApp(DETAIL_RATES);

    await userEvent.click(await screen.findByRole("button", { name: /History for Peak season/ }));
    const dialog = await screen.findByRole("dialog", { name: /Rate history: Deluxe Sea View/ });
    const statuses = within(dialog)
      .getAllByText(/^(Active|Superseded)$/)
      .map((el) => el.textContent);
    expect(statuses).toEqual(["Superseded", "Active"]);
    expect(within(dialog).getByText(/Ended: Card updated/)).toBeVisible();
  });

  it("retires a rate with a reason, sending its version", async () => {
    let body: unknown;
    asRatesUser([
      http.get(RATES_PATH, () => HttpResponse.json({ items: [hotelRate()] })),
      http.post(`${RATE_PREFIX}/retire`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(
          hotelRate({ status: "RETIRED", version: 2, endReason: "Season ended" }),
        );
      }),
    ]);
    renderApp(DETAIL_RATES);

    await userEvent.click(await screen.findByRole("button", { name: "Retire Peak season" }));
    const dialog = await screen.findByRole("dialog", { name: "Retire rate" });
    await userEvent.type(within(dialog).getByLabelText(/^Reason/), "Season ended early");
    await userEvent.click(within(dialog).getByRole("button", { name: "Retire rate" }));

    expect(await screen.findByText("Rate retired.")).toBeVisible();
    expect(body).toEqual({ expectedVersion: 1, reason: "Season ended early" });
  });

  it("asks for the superseded and retired rows only when the switch is on", async () => {
    asRatesUser();
    renderApp(DETAIL_RATES);
    await screen.findByRole("button", { name: "Add rate" });
    await userEvent.click(screen.getByRole("checkbox", { name: "Show superseded and retired" }));
    await waitFor(() =>
      expect(
        recordedRequests.some((r) => r.url.includes(`/hotels/${HOTEL_ID}/rates?status=all`)),
      ).toBe(true),
    );
  });

  it("shows a revision's amount as 'Not offered' when a column is null", async () => {
    asRatesUser();
    renderApp(DETAIL_RATES);
    const row = (await screen.findByRole("button", { name: "Retire Peak season" })).closest("tr");
    expect(row).toHaveTextContent("Not offered");
    expect(row).toHaveTextContent("₹15,000.00");
    expect(row).toHaveTextContent("₹18,000.00");
  });
});
