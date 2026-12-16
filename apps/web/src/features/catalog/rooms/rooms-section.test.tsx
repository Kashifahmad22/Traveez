import { configure, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { makeGrantedUser } from "@/test/fixtures";
import { HOTEL_ID, hotelDetail } from "@/test/catalog-fixtures";
import { ROOM_ID, roomCategory } from "@/test/hotel-rates-fixtures";
import { catalogHandlers } from "@/test/msw/catalog-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";

configure({ asyncUtilTimeout: 5000 });
registerMswLifecycle();

const ME = "/api/v1/me";
const DETAIL_ROOMS = `/catalog/hotel-properties/${HOTEL_ID}?tab=rooms`;
const ROOMS_PATH = `/api/v1/hotels/${HOTEL_ID}/rooms`;

function asUser(
  overrides: Parameters<typeof server.use>[0][] = [],
  allowedActions = ["edit", "archive"],
) {
  server.use(
    ...overrides,
    ...catalogHandlers([
      http.get(`/api/v1/hotels/${HOTEL_ID}`, () =>
        HttpResponse.json(hotelDetail({ allowedActions: allowedActions as never })),
      ),
    ]),
    http.get(ME, () =>
      HttpResponse.json(makeGrantedUser(["hotels.view", "hotels.edit", "hotels.delete"])),
    ),
  );
}

describe("rooms tab", () => {
  it("shows the occupancy rule on the maximum occupancy field and sends nothing", async () => {
    let posted = false;
    asUser([
      http.post(ROOMS_PATH, () => {
        posted = true;
        return HttpResponse.json(roomCategory(), { status: 201 });
      }),
    ]);
    renderApp(DETAIL_ROOMS);

    await userEvent.click(await screen.findByRole("button", { name: "Add room category" }));
    const dialog = await screen.findByRole("dialog", { name: "Add room category" });
    await userEvent.type(within(dialog).getByLabelText(/^Name/), "Family Suite");
    await userEvent.clear(within(dialog).getByLabelText(/Max occupancy/));
    await userEvent.type(within(dialog).getByLabelText(/Max occupancy/), "5");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add room category" }));

    expect(
      await within(dialog).findByText(
        "maxOccupancy must be at least maxAdults and at most maxAdults + maxChildren",
      ),
    ).toBeVisible();
    expect(posted).toBe(false);
  });

  it("adds a room category with its occupancy and bed type", async () => {
    let body: unknown;
    asUser([
      http.get(ROOMS_PATH, () => HttpResponse.json({ items: [] })),
      http.post(ROOMS_PATH, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(roomCategory({ name: "Family Suite" }), { status: 201 });
      }),
    ]);
    renderApp(DETAIL_ROOMS);

    await userEvent.click(await screen.findByRole("button", { name: "Add room category" }));
    const dialog = await screen.findByRole("dialog", { name: "Add room category" });
    await userEvent.type(within(dialog).getByLabelText(/^Name/), "Family Suite");
    await userEvent.selectOptions(within(dialog).getByLabelText("Bed type"), "TWIN");
    await userEvent.clear(within(dialog).getByLabelText(/Max children/));
    await userEvent.type(within(dialog).getByLabelText(/Max children/), "2");
    await userEvent.clear(within(dialog).getByLabelText(/Max occupancy/));
    await userEvent.type(within(dialog).getByLabelText(/Max occupancy/), "4");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add room category" }));

    expect(await screen.findByText("Room category added.")).toBeVisible();
    expect(body).toEqual({
      name: "Family Suite",
      maxAdults: 2,
      maxChildren: 2,
      maxOccupancy: 4,
      bedType: "TWIN",
    });
  });

  it("archives a room with a reason, sending its version", async () => {
    let body: unknown;
    asUser([
      http.post(`/api/v1/hotel-rooms/${ROOM_ID}/archive`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(roomCategory({ archived: true, version: 3 }));
      }),
    ]);
    renderApp(DETAIL_ROOMS);

    await userEvent.click(await screen.findByRole("button", { name: "Archive Deluxe Sea View" }));
    const dialog = await screen.findByRole("dialog", { name: "Archive room category" });
    await userEvent.type(within(dialog).getByLabelText("Reason"), "Closed for repairs");
    await userEvent.click(within(dialog).getByRole("button", { name: "Archive room category" }));

    expect(await screen.findByText("Deluxe Sea View archived.")).toBeVisible();
    expect(body).toEqual({ expectedVersion: 2, reason: "Closed for repairs" });
  });

  it("shows the reload prompt when the room changed under the user (409)", async () => {
    asUser([http.patch(`/api/v1/hotel-rooms/${ROOM_ID}`, () => problem(409, "VERSION_CONFLICT"))]);
    renderApp(DETAIL_ROOMS);

    await userEvent.click(await screen.findByRole("button", { name: "Edit Deluxe Sea View" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit Deluxe Sea View" });
    await userEvent.type(within(dialog).getByLabelText(/^Name/), " Balcony");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save room category" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/Reload the latest version/);
  });

  it("offers no add or change controls when the hotel does not allow edits", async () => {
    asUser([], []);
    renderApp(DETAIL_ROOMS);

    expect(await screen.findByRole("table")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Add room category" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Archive Deluxe Sea View" }),
    ).not.toBeInTheDocument();
  });
});
