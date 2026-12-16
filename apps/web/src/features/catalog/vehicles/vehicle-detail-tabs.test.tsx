import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { makeGrantedUser } from "@/test/fixtures";
import { VEHICLE_ID, vehicleDetail } from "@/test/catalog-fixtures";
import { catalogHandlers } from "@/test/msw/catalog-handlers";
import { recordedRequests } from "@/test/msw/handlers";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";

registerMswLifecycle();

const ME = "/api/v1/me";
const DETAIL_PATH = `/catalog/vehicles/${VEHICLE_ID}`;

function asUser(keys: string[], sensitive: string[] = []) {
  server.use(
    ...catalogHandlers([
      http.get(`/api/v1/transport/vehicles/${VEHICLE_ID}`, () =>
        HttpResponse.json(vehicleDetail()),
      ),
    ]),
    http.get(ME, () => HttpResponse.json(makeGrantedUser(keys, { sensitive: sensitive as never }))),
  );
}

/** Every request whose path contains the fragment (the rate and history routes, for example). */
function requestsTo(fragment: string): string[] {
  return recordedRequests
    .map((r) => new URL(r.url).pathname)
    .filter((path) => path.includes(fragment));
}

describe("vehicle detail tabs and the transport_costs key", () => {
  it("lists only Details and Availability without sensitive.transport_costs, and fires no rate request", async () => {
    asUser(["transport.view", "transport.edit"]);
    renderApp(DETAIL_PATH);

    expect(
      await screen.findByRole("heading", { level: 1, name: "Toyota Innova Crysta" }),
    ).toBeVisible();
    const tabs = screen.getByRole("tablist", { name: "Vehicle sections" });
    expect(
      within(tabs)
        .getAllByRole("tab")
        .map((t) => t.textContent),
    ).toEqual(["Details", "Availability"]);

    await userEvent.click(screen.getByRole("tab", { name: "Availability" }));
    expect(await screen.findByRole("heading", { name: "Availability" })).toBeVisible();

    expect(requestsTo("/rates")).toEqual([]);
    expect(requestsTo("/transport-rates")).toEqual([]);
  });

  it("falls back to Details for ?tab=rates without the key, and sends no rate request", async () => {
    asUser(["transport.view"], ["sensitive.hotel_rates"]);
    renderApp(`${DETAIL_PATH}?tab=rates`);

    expect(await screen.findByRole("region", { name: "Vehicle" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Details" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: "Rates" })).not.toBeInTheDocument();
    expect(requestsTo("/rates")).toEqual([]);
  });

  it("shows Rates to a holder of sensitive.transport_costs and loads them only when opened", async () => {
    asUser(["transport.view", "transport.edit"], ["sensitive.transport_costs"]);
    renderApp(DETAIL_PATH);

    await screen.findByRole("heading", { level: 1, name: "Toyota Innova Crysta" });
    expect(requestsTo("/rates")).toEqual([]);
    await userEvent.click(screen.getByRole("tab", { name: "Rates" }));
    expect(await screen.findByRole("heading", { name: "Rates" })).toBeVisible();
    await waitFor(() =>
      expect(requestsTo("/rates")).toEqual([`/api/v1/transport/vehicles/${VEHICLE_ID}/rates`]),
    );
  });

  it("gives the owner every tab", async () => {
    server.use(
      ...catalogHandlers([
        http.get(`/api/v1/transport/vehicles/${VEHICLE_ID}`, () =>
          HttpResponse.json(vehicleDetail()),
        ),
      ]),
      http.get(ME, () => HttpResponse.json(makeGrantedUser([], { isOwner: true }))),
    );
    renderApp(DETAIL_PATH);

    await screen.findByRole("heading", { level: 1, name: "Toyota Innova Crysta" });
    const tabs = screen.getByRole("tablist", { name: "Vehicle sections" });
    expect(
      within(tabs)
        .getAllByRole("tab")
        .map((t) => t.textContent),
    ).toEqual(["Details", "Availability", "Rates"]);
  });
});
