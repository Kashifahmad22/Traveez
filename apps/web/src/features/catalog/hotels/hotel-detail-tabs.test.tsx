import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { makeGrantedUser, makeUser } from "@/test/fixtures";
import { HOTEL_ID } from "@/test/catalog-fixtures";
import { catalogHandlers } from "@/test/msw/catalog-handlers";
import { recordedRequests } from "@/test/msw/handlers";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { visibleHotelTabs } from "./hotel-detail-tabs";

registerMswLifecycle();

const ME = "/api/v1/me";
const DETAIL_PATH = `/catalog/hotel-properties/${HOTEL_ID}`;

function asUser(keys: string[], sensitive: string[] = []) {
  server.use(
    ...catalogHandlers(),
    http.get(ME, () => HttpResponse.json(makeGrantedUser(keys, { sensitive: sensitive as never }))),
  );
}

/** Every request whose path contains the fragment (contracts and rates routes, for example). */
function requestsTo(fragment: string): string[] {
  return recordedRequests
    .map((r) => new URL(r.url).pathname)
    .filter((path) => path.includes(fragment));
}

describe("hotel detail tabs and the hotel_rates key", () => {
  it("lists only Details, Rooms and Availability without sensitive.hotel_rates", () => {
    expect(visibleHotelTabs(makeGrantedUser(["hotels.view"]))).toEqual([
      "details",
      "rooms",
      "availability",
    ]);
    expect(
      visibleHotelTabs(
        makeGrantedUser(["hotels.view"], { sensitive: ["sensitive.margins"] as never }),
      ),
    ).toEqual(["details", "rooms", "availability"]);
  });

  it("shows the owner every tab, since the owner holds every sensitive key", () => {
    expect(visibleHotelTabs(makeUser({ isOwner: true }))).toEqual([
      "details",
      "rooms",
      "availability",
      "contracts",
      "rates",
    ]);
  });

  it("renders no Contracts or Rates tab and fires no contract or rate request without the key", async () => {
    asUser(["hotels.view", "hotels.edit"]);
    renderApp(DETAIL_PATH);

    expect(await screen.findByRole("heading", { level: 1, name: "Sea View Resort" })).toBeVisible();
    const tabs = screen.getByRole("tablist", { name: "Hotel sections" });
    expect(
      within(tabs)
        .getAllByRole("tab")
        .map((t) => t.textContent),
    ).toEqual(["Details", "Rooms", "Availability"]);

    await userEvent.click(screen.getByRole("tab", { name: "Rooms" }));
    expect(await screen.findByRole("heading", { name: "Rooms" })).toBeVisible();
    await userEvent.click(screen.getByRole("tab", { name: "Availability" }));
    expect(await screen.findByRole("heading", { name: "Availability" })).toBeVisible();

    expect(requestsTo("/contracts")).toEqual([]);
    expect(requestsTo("/rates")).toEqual([]);
    expect(requestsTo("/hotel-rates")).toEqual([]);
  });

  it("falls back to Details when the URL asks for Rates without the key, and sends no rate request", async () => {
    asUser(["hotels.view"]);
    renderApp(`${DETAIL_PATH}?tab=rates`);

    expect(await screen.findByRole("region", { name: "Property" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Details" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: "Rates" })).not.toBeInTheDocument();
    expect(requestsTo("/rates")).toEqual([]);
  });

  it("shows Contracts and Rates to a holder of sensitive.hotel_rates, and loads rates when opened", async () => {
    asUser(["hotels.view"], ["sensitive.hotel_rates"]);
    renderApp(DETAIL_PATH);

    await screen.findByRole("heading", { level: 1, name: "Sea View Resort" });
    expect(screen.getByRole("tab", { name: "Contracts" })).toBeVisible();
    await userEvent.click(screen.getByRole("tab", { name: "Rates" }));
    expect(await screen.findByRole("heading", { name: "Rates" })).toBeVisible();
    await waitFor(() => expect(requestsTo("/rates")).toEqual([`/api/v1/hotels/${HOTEL_ID}/rates`]));
  });
});
