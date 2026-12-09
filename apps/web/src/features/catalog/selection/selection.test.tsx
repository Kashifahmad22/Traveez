import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { FORBIDDEN_MESSAGE } from "@/components/states/forbidden-state";
import { NOT_FOUND_MESSAGE } from "@/components/states/not-found-state";
import { makeGrantedUser } from "@/test/fixtures";
import {
  HOTEL_ID,
  VEHICLE_ID,
  hotelSelection,
  selectionPage,
  vehicleSelection,
} from "@/test/catalog-fixtures";
import { SELECTION_HOTELS, SELECTION_VEHICLES, catalogHandlers } from "@/test/msw/catalog-handlers";
import { recordedRequests } from "@/test/msw/handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";

vi.setConfig({ testTimeout: 20_000 });
registerMswLifecycle();

const ME = "/api/v1/me";
const PICKER_PATH = "/trips/catalog-selection";
const SELECTION_KEYS = ["itineraries.create"];

function asUser(keys: string[]) {
  server.use(http.get(ME, () => HttpResponse.json(makeGrantedUser(keys))));
}

function lastQuery(base: string): URLSearchParams | undefined {
  const last = recordedRequests
    .filter((r) => r.method === "GET" && new URL(r.url).pathname === base)
    .at(-1);
  return last ? new URL(last.url).searchParams : undefined;
}

/** The page's main region. It appears once the session is confirmed, so the helper waits for it. */
async function main() {
  return within(await screen.findByRole("main"));
}

const SEA_VIEW = "Sea View Resort";

describe("catalogue selection: hotels", () => {
  it("renders the cards from the selection projection, with city, category and state", async () => {
    server.use(
      ...catalogHandlers([
        http.get(SELECTION_HOTELS, () =>
          HttpResponse.json(
            selectionPage([
              hotelSelection(),
              hotelSelection({
                id: "01970000-0000-7000-8000-000000008003",
                name: "Hill Stay",
                city: "Shimla",
                starCategory: null,
                stateCode: null,
              }),
            ]),
          ),
        ),
      ]),
    );
    asUser(SELECTION_KEYS);
    renderApp(PICKER_PATH);

    expect(
      await (await main()).findByRole("heading", { level: 1, name: "Hotel and vehicle picker" }),
    ).toBeVisible();
    const list = await (await main()).findByRole("list", { name: "Hotels" });
    expect(within(list).getByText(SEA_VIEW)).toBeVisible();
    expect(within(list).getByText("Goa")).toBeVisible();
    expect(within(list).getByText("4 star · State 30")).toBeVisible();
    expect(within(list).getByText("Category not set")).toBeVisible();
    expect(screen.getByText("Showing 1–2 of 2")).toBeVisible();
  });

  it("never shows a supplier name, contact or cost on this screen", async () => {
    server.use(
      ...catalogHandlers([
        http.get(SELECTION_HOTELS, () => HttpResponse.json(selectionPage([hotelSelection()]))),
      ]),
    );
    asUser(SELECTION_KEYS);
    renderApp(PICKER_PATH);
    await (await main()).findByRole("list", { name: "Hotels" });
    await userEvent.click(
      (await main()).getByRole("button", { name: /details for sea view resort/i }),
    );
    await screen.findByRole("dialog", { name: "Hotel details" });
    const text = (await screen.findByRole("main")).textContent ?? "";
    expect(text).not.toContain("Sea View Resorts Pvt Ltd");
    expect(text).not.toContain("Ravi Kumar");
    expect(text).not.toContain("+919876543210");
    expect(text).not.toContain("Ask for room 204");
  });

  it("sends the city and category filters, and the search text, as the selection query", async () => {
    server.use(...catalogHandlers());
    asUser(SELECTION_KEYS);
    renderApp(PICKER_PATH);
    await (await main()).findByText("No hotels are available to pick yet.");

    await userEvent.type((await main()).getByRole("searchbox", { name: "Search" }), "Sea");
    await userEvent.type((await main()).getByLabelText("City"), "Goa");
    await userEvent.selectOptions((await main()).getByLabelText("Category"), "FOUR_STAR");

    await waitFor(
      () => {
        const query = lastQuery(SELECTION_HOTELS);
        expect(query?.get("q")).toBe("Sea");
        expect(query?.get("city")).toBe("Goa");
        expect(query?.get("starCategory")).toBe("FOUR_STAR");
      },
      { timeout: 3000 },
    );
    expect(await (await main()).findByText("No matches for these filters.")).toBeVisible();
  });

  it("selects a hotel into the Selected list, and removes it again", async () => {
    server.use(
      ...catalogHandlers([
        http.get(SELECTION_HOTELS, () => HttpResponse.json(selectionPage([hotelSelection()]))),
      ]),
    );
    asUser(SELECTION_KEYS);
    renderApp(PICKER_PATH);

    await userEvent.click(
      await (await main()).findByRole("button", { name: `Select ${SEA_VIEW}` }),
    );
    const selected = screen.getByRole("region", { name: "Selected for itinerary" });
    expect(within(selected).getByText(SEA_VIEW)).toBeVisible();
    expect(within(selected).getByText("Hotel")).toBeVisible();
    expect((await main()).getByText("Selected")).toBeVisible();

    await userEvent.click(within(selected).getByRole("button", { name: `Remove ${SEA_VIEW}` }));
    expect(within(selected).getByText("Nothing selected yet.")).toBeVisible();
    expect(screen.queryByText("Selected")).not.toBeInTheDocument();
  });

  it("keeps the selection when the user switches tabs and comes back", async () => {
    server.use(
      ...catalogHandlers([
        http.get(SELECTION_HOTELS, () => HttpResponse.json(selectionPage([hotelSelection()]))),
        http.get(SELECTION_VEHICLES, () => HttpResponse.json(selectionPage([vehicleSelection()]))),
      ]),
    );
    asUser(SELECTION_KEYS);
    renderApp(PICKER_PATH);
    await userEvent.click(
      await (await main()).findByRole("button", { name: `Select ${SEA_VIEW}` }),
    );
    await userEvent.click(screen.getByRole("tab", { name: "Vehicles" }));
    await (await main()).findByRole("list", { name: "Vehicles" });
    await userEvent.click(screen.getByRole("tab", { name: "Hotels" }));
    await (await main()).findByRole("list", { name: "Hotels" });
    const selected = screen.getByRole("region", { name: "Selected for itinerary" });
    expect(within(selected).getByText(SEA_VIEW)).toBeVisible();
  });

  it("opens the details, calls only the selection detail, and selects from the dialog", async () => {
    server.use(
      ...catalogHandlers([
        http.get(SELECTION_HOTELS, () => HttpResponse.json(selectionPage([hotelSelection()]))),
        http.get(`${SELECTION_HOTELS}/:hotelId`, () => HttpResponse.json(hotelSelection())),
      ]),
    );
    asUser(SELECTION_KEYS);
    renderApp(PICKER_PATH);
    await userEvent.click(
      await (await main()).findByRole("button", { name: /details for sea view resort/i }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Hotel details" });
    expect(await within(dialog).findByText("Calangute Beach Road")).toBeVisible();
    expect(within(dialog).getByText("Breakfast (CP)")).toBeVisible();
    expect(
      recordedRequests.some((r) => new URL(r.url).pathname === `${SELECTION_HOTELS}/${HOTEL_ID}`),
    ).toBe(true);

    await userEvent.click(within(dialog).getByRole("button", { name: "Select for itinerary" }));
    expect(within(dialog).getByRole("button", { name: "Remove from selection" })).toBeVisible();
  });

  it("a hotel archived after the list loaded shows the not-found view in its details", async () => {
    server.use(
      ...catalogHandlers([
        http.get(SELECTION_HOTELS, () => HttpResponse.json(selectionPage([hotelSelection()]))),
        http.get(`${SELECTION_HOTELS}/:hotelId`, () => problem(404, "NOT_FOUND")),
      ]),
    );
    asUser(SELECTION_KEYS);
    renderApp(PICKER_PATH);
    await userEvent.click(
      await (await main()).findByRole("button", { name: /details for sea view resort/i }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Hotel details" });
    expect(await within(dialog).findByText(NOT_FOUND_MESSAGE)).toBeVisible();
  });

  it("shows the empty state when no hotel is available", async () => {
    server.use(...catalogHandlers());
    asUser(SELECTION_KEYS);
    renderApp(PICKER_PATH);
    expect(await (await main()).findByText("No hotels are available to pick yet.")).toBeVisible();
  });

  it("shows an error with retry, and loads the cards on Retry", async () => {
    let calls = 0;
    server.use(
      ...catalogHandlers([
        http.get(SELECTION_HOTELS, () => {
          calls += 1;
          if (calls <= 3) return problem(500, "INTERNAL_ERROR");
          return HttpResponse.json(selectionPage([hotelSelection()]));
        }),
      ]),
    );
    asUser(SELECTION_KEYS);
    renderApp(PICKER_PATH);
    await userEvent.click(
      await (await main()).findByRole("button", { name: "Retry" }, { timeout: 8000 }),
    );
    expect(await (await main()).findByRole("button", { name: `Select ${SEA_VIEW}` })).toBeVisible();
  });

  it("shows the denied view when the selection answers 403", async () => {
    server.use(
      ...catalogHandlers([
        http.get(SELECTION_HOTELS, () =>
          problem(403, "FORBIDDEN", { requiredPermission: "itineraries.create" }),
        ),
      ]),
    );
    asUser(SELECTION_KEYS);
    renderApp(PICKER_PATH);
    expect(await screen.findByText(FORBIDDEN_MESSAGE)).toBeVisible();
  });

  it("without itineraries.create the picker is the denied view and makes no selection call", async () => {
    server.use(...catalogHandlers());
    asUser(["hotels.view", "transport.view", "suppliers.view"]);
    renderApp(PICKER_PATH);
    expect(await screen.findByText(FORBIDDEN_MESSAGE)).toBeVisible();
    expect(
      recordedRequests.some((r) => new URL(r.url).pathname.startsWith("/api/v1/catalog/selection")),
    ).toBe(false);
  });
});

describe("catalogue selection: vehicles", () => {
  it("lists vehicles with type, seats and base city, and sends the type and seat filters", async () => {
    server.use(
      ...catalogHandlers([
        http.get(SELECTION_VEHICLES, () => HttpResponse.json(selectionPage([vehicleSelection()]))),
      ]),
    );
    asUser(SELECTION_KEYS);
    renderApp(`${PICKER_PATH}`);
    await userEvent.click(await screen.findByRole("tab", { name: "Vehicles" }));
    const list = await (await main()).findByRole("list", { name: "Vehicles" });
    expect(within(list).getByText("MUV · 7 seats · AC")).toBeVisible();
    expect(within(list).getByText("Jaipur")).toBeVisible();

    await userEvent.selectOptions((await main()).getByLabelText("Vehicle type"), "MUV");
    await userEvent.selectOptions((await main()).getByLabelText("Seats"), "7");
    await waitFor(() => {
      expect(lastQuery(SELECTION_VEHICLES)?.get("vehicleType")).toBe("MUV");
      expect(lastQuery(SELECTION_VEHICLES)?.get("minSeats")).toBe("7");
    });
  });

  it("selects a vehicle and shows it in the Selected list with its type", async () => {
    server.use(
      ...catalogHandlers([
        http.get(SELECTION_VEHICLES, () => HttpResponse.json(selectionPage([vehicleSelection()]))),
      ]),
    );
    asUser(SELECTION_KEYS);
    renderApp(PICKER_PATH);
    await userEvent.click(await screen.findByRole("tab", { name: "Vehicles" }));
    await userEvent.click(
      await (await main()).findByRole("button", { name: "Select Toyota Innova Crysta" }),
    );
    const selected = screen.getByRole("region", { name: "Selected for itinerary" });
    expect(within(selected).getByText("Vehicle")).toBeVisible();
    expect(within(selected).getByText("Jaipur")).toBeVisible();
  });

  it("never calls the management routes or a supplier endpoint while picking", async () => {
    server.use(
      ...catalogHandlers([
        http.get(SELECTION_HOTELS, () => HttpResponse.json(selectionPage([hotelSelection()]))),
        http.get(SELECTION_VEHICLES, () =>
          HttpResponse.json(selectionPage([vehicleSelection({ id: VEHICLE_ID })])),
        ),
      ]),
    );
    asUser(SELECTION_KEYS);
    renderApp(PICKER_PATH);
    await userEvent.click(
      await (await main()).findByRole("button", { name: `Select ${SEA_VIEW}` }),
    );
    await userEvent.click(screen.getByRole("tab", { name: "Vehicles" }));
    await userEvent.click(
      await (await main()).findByRole("button", { name: "Select Toyota Innova Crysta" }),
    );
    await userEvent.click(screen.getByRole("tab", { name: "Hotels" }));
    await userEvent.click(
      (await main()).getByRole("button", { name: /details for sea view resort/i }),
    );
    await screen.findByRole("dialog", { name: "Hotel details" });

    const paths = recordedRequests.map((r) => new URL(r.url).pathname);
    const forbidden = paths.filter(
      (p) =>
        p === "/api/v1/hotels" ||
        p.startsWith("/api/v1/hotels/") ||
        p.startsWith("/api/v1/transport") ||
        p.includes("supplier") ||
        p.includes("vendor") ||
        p.startsWith("/api/v1/suppliers"),
    );
    expect(forbidden).toEqual([]);
    expect(paths).toContain(SELECTION_HOTELS);
    expect(paths).toContain(SELECTION_VEHICLES);
  });

  it("shows the vehicle empty state when none is available", async () => {
    server.use(...catalogHandlers());
    asUser(SELECTION_KEYS);
    renderApp(PICKER_PATH);
    await userEvent.click(await screen.findByRole("tab", { name: "Vehicles" }));
    expect(await (await main()).findByText("No vehicles are available to pick yet.")).toBeVisible();
  });

  it("an error on the vehicle list shows the error view, not the cards", async () => {
    server.use(
      ...catalogHandlers([http.get(SELECTION_VEHICLES, () => problem(500, "INTERNAL_ERROR"))]),
    );
    asUser(SELECTION_KEYS);
    renderApp(PICKER_PATH);
    await userEvent.click(await screen.findByRole("tab", { name: "Vehicles" }));
    expect(
      await (await main()).findByRole("button", { name: "Retry" }, { timeout: 8000 }),
    ).toBeVisible();
  });
});
