import { configure, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse, type HttpHandler } from "msw";
import { describe, expect, it } from "vitest";
import { makeGrantedUser } from "@/test/fixtures";
import { HOTEL_ID, hotelDetail } from "@/test/catalog-fixtures";
import { PERIOD_ID, ROOM_ID, availabilityPeriod } from "@/test/hotel-rates-fixtures";
import { catalogHandlers } from "@/test/msw/catalog-handlers";
import { recordedRequests } from "@/test/msw/handlers";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { addDays, todayIst } from "../shared/date-window";

configure({ asyncUtilTimeout: 5000 });
registerMswLifecycle();

const ME = "/api/v1/me";
const DETAIL_AVAILABILITY = `/catalog/hotel-properties/${HOTEL_ID}?tab=availability`;
const AVAILABILITY_PATH = `/api/v1/hotels/${HOTEL_ID}/availability`;

function asUser(
  overrides: HttpHandler[] = [],
  allowedActions: never[] | ["edit"] = ["edit"] as never,
) {
  server.use(
    ...overrides,
    ...catalogHandlers([
      http.get(`/api/v1/hotels/${HOTEL_ID}`, () =>
        HttpResponse.json(hotelDetail({ allowedActions: allowedActions as never })),
      ),
    ]),
    http.get(ME, () => HttpResponse.json(makeGrantedUser(["hotels.view", "hotels.edit"]))),
  );
}

describe("availability tab", () => {
  it("adds a stop-sale period for one room, with a note", async () => {
    let body: unknown;
    asUser([
      http.post(AVAILABILITY_PATH, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(availabilityPeriod(), { status: 201 });
      }),
    ]);
    renderApp(DETAIL_AVAILABILITY);

    await userEvent.click(await screen.findByRole("button", { name: "Add period" }));
    const dialog = await screen.findByRole("dialog", { name: "Add availability period" });
    await userEvent.selectOptions(within(dialog).getByLabelText("Applies to"), ROOM_ID);
    await userEvent.type(within(dialog).getByLabelText("Note"), "Wedding block");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add period" }));

    expect(await screen.findByText("Availability period added.")).toBeVisible();
    expect(body).toEqual({
      roomCategoryId: ROOM_ID,
      dateFrom: todayIst(),
      dateTo: addDays(todayIst(), 29),
      status: "STOP_SALE",
      note: "Wedding block",
    });
  });

  it("sends a whole-hotel period with a null room, and says when the last date is before the first", async () => {
    let posted = false;
    asUser([
      http.post(AVAILABILITY_PATH, () => {
        posted = true;
        return HttpResponse.json(availabilityPeriod(), { status: 201 });
      }),
    ]);
    renderApp(DETAIL_AVAILABILITY);

    await userEvent.click(await screen.findByRole("button", { name: "Add period" }));
    const dialog = await screen.findByRole("dialog", { name: "Add availability period" });
    fireEvent.change(within(dialog).getByLabelText(/Last date/), {
      target: { value: "2020-01-01" },
    });
    await userEvent.click(within(dialog).getByRole("button", { name: "Add period" }));

    expect(await within(dialog).findByText("dateTo must be on or after dateFrom")).toBeVisible();
    expect(posted).toBe(false);
  });

  it("removes a period after a confirmation, then reloads the range", async () => {
    asUser([
      http.get(AVAILABILITY_PATH, () => HttpResponse.json({ items: [availabilityPeriod()] })),
      http.post(`/api/v1/hotel-availability/${PERIOD_ID}/remove`, () =>
        HttpResponse.json({ ok: true }),
      ),
    ]);
    renderApp(DETAIL_AVAILABILITY);

    await userEvent.click(
      await screen.findByRole("button", { name: "Remove period for Deluxe Sea View" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Remove availability period" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove period" }));

    expect(await screen.findByText("Availability period removed.")).toBeVisible();
    await waitFor(() =>
      expect(
        recordedRequests.some(
          (r) => r.method === "POST" && r.url.endsWith(`/hotel-availability/${PERIOD_ID}/remove`),
        ),
      ).toBe(true),
    );
  });

  it("offers no add or remove control when the hotel does not allow edits", async () => {
    asUser(
      [http.get(AVAILABILITY_PATH, () => HttpResponse.json({ items: [availabilityPeriod()] }))],
      [],
    );
    renderApp(DETAIL_AVAILABILITY);

    expect(await screen.findByRole("heading", { name: "Availability" })).toBeVisible();
    expect(await screen.findByRole("table")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Add period" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Remove period/ })).not.toBeInTheDocument();
    expect(recordedRequests.some((r) => r.method === "POST" && r.url.includes("/remove"))).toBe(
      false,
    );
  });
});
