import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { FORBIDDEN_MESSAGE } from "@/components/states/forbidden-state";
import { NOT_FOUND_MESSAGE } from "@/components/states/not-found-state";
import { makeGrantedUser } from "@/test/fixtures";
import { HOTEL_ID, hotelDetail, hotelPage, hotelSummary } from "@/test/catalog-fixtures";
import { HOTELS_PATH, catalogHandlers } from "@/test/msw/catalog-handlers";
import { recordedRequests } from "@/test/msw/handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { SUPPLIER_HOTEL, supplierPage, supplierSummary } from "@/test/supplier-fixtures";
import { renderApp } from "@/test/render-app";
import { CATALOG_ARCHIVED_MESSAGE, CATALOG_VERSION_CONFLICT_MESSAGE } from "../messages";

vi.setConfig({ testTimeout: 20_000 });
registerMswLifecycle();

const ME = "/api/v1/me";
const LIST_PATH = "/catalog/hotel-properties";
const DETAIL_PATH = `${LIST_PATH}/${HOTEL_ID}`;
const EDIT_PATH = `${DETAIL_PATH}/edit`;
const HOTEL_SUPPLIERS = "/api/v1/hotel-suppliers";

function asUser(keys: string[]) {
  server.use(http.get(ME, () => HttpResponse.json(makeGrantedUser(keys))));
}

/** The last GET to the hotel list, as URLSearchParams. */
function lastListQuery(): URLSearchParams | undefined {
  const requests = recordedRequests.filter(
    (r) => r.method === "GET" && new URL(r.url).pathname === HOTELS_PATH,
  );
  const last = requests.at(-1);
  return last ? new URL(last.url).searchParams : undefined;
}

function supplierPaths(): string[] {
  return recordedRequests
    .filter((r) => r.method === "GET")
    .map((r) => new URL(r.url).pathname)
    .filter((p) => /supplier|vendor|hotel-suppliers|transport/.test(p));
}

const OWNER_KEYS = ["hotels.view", "hotels.create", "hotels.edit", "hotels.delete"];

describe("hotel properties: list", () => {
  it("shows each hotel with its supplier, category, city and status, and the server's total", async () => {
    server.use(
      ...catalogHandlers([
        http.get(HOTELS_PATH, () =>
          HttpResponse.json(
            hotelPage(
              [
                hotelSummary(),
                hotelSummary({
                  id: "01970000-0000-7000-8000-000000008009",
                  name: "Hill Stay",
                  city: "Shimla",
                  starCategory: null,
                  archived: true,
                }),
              ],
              42,
            ),
          ),
        ),
      ]),
    );
    asUser(["hotels.view"]);
    renderApp(LIST_PATH);

    expect(
      await screen.findByRole("heading", { level: 1, name: "Hotel properties" }),
    ).toBeVisible();
    const row = (await screen.findByRole("link", { name: "Sea View Resort" })).closest("tr");
    expect(row).toHaveTextContent("Sea View Resorts Pvt Ltd");
    expect(row).toHaveTextContent("4 star");
    expect(row).toHaveTextContent("Goa");
    expect(row).toHaveTextContent("Active");
    expect(screen.getByRole("link", { name: "Hill Stay" }).closest("tr")).toHaveTextContent(
      "Archived",
    );
    expect(screen.getByText("Showing 1–2 of 42")).toBeVisible();
  });

  it("says there are no hotel properties yet when the list is empty", async () => {
    server.use(...catalogHandlers());
    asUser(["hotels.view"]);
    renderApp(LIST_PATH);
    expect(await screen.findByText("No hotel properties yet.")).toBeVisible();
  });

  it("says no hotels match when a filter removes every row, and sends the filter to the API", async () => {
    server.use(...catalogHandlers());
    asUser(["hotels.view"]);
    renderApp(`${LIST_PATH}?q=nothing&star=LUXURY`);
    expect(await screen.findByText("No hotel properties match these filters.")).toBeVisible();
    expect(lastListQuery()?.get("q")).toBe("nothing");
    expect(lastListQuery()?.get("starCategory")).toBe("LUXURY");
    expect(lastListQuery()?.get("includeArchived")).toBe("false");
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeVisible();
  });

  it("debounces the search box and writes the trimmed text to the query", async () => {
    server.use(...catalogHandlers());
    asUser(["hotels.view"]);
    renderApp(LIST_PATH);
    await screen.findByText("No hotel properties yet.");
    await userEvent.type(screen.getByRole("searchbox", { name: "Search" }), "Sea View");
    await waitFor(() => expect(lastListQuery()?.get("q")).toBe("Sea View"), { timeout: 3000 });
  });

  it("sends includeArchived=true when the archived switch is on", async () => {
    server.use(...catalogHandlers());
    asUser(["hotels.view"]);
    renderApp(LIST_PATH);
    await screen.findByText("No hotel properties yet.");
    await userEvent.click(screen.getByRole("checkbox", { name: "Include archived" }));
    await waitFor(() => expect(lastListQuery()?.get("includeArchived")).toBe("true"));
  });

  it("shows a retry after the automatic retries fail, and loads the rows on Retry", async () => {
    let calls = 0;
    server.use(
      ...catalogHandlers([
        http.get(HOTELS_PATH, () => {
          calls += 1;
          // One request plus two automatic retries (see lib/query-client.ts) all fail.
          if (calls <= 3) return problem(500, "INTERNAL_ERROR");
          return HttpResponse.json(hotelPage([hotelSummary()]));
        }),
      ]),
    );
    asUser(["hotels.view"]);
    renderApp(LIST_PATH);
    await userEvent.click(await screen.findByRole("button", { name: "Retry" }, { timeout: 8000 }));
    expect(await screen.findByRole("link", { name: "Sea View Resort" })).toBeVisible();
  });

  it("shows the permission-denied view when the list answers 403", async () => {
    server.use(
      ...catalogHandlers([
        http.get(HOTELS_PATH, () =>
          problem(403, "FORBIDDEN", { requiredPermission: "hotels.view" }),
        ),
      ]),
    );
    asUser(["hotels.view"]);
    renderApp(LIST_PATH);
    expect(await screen.findByText(FORBIDDEN_MESSAGE)).toBeVisible();
  });

  it("without hotels.view shows the denied view and makes no hotel call", async () => {
    server.use(...catalogHandlers());
    asUser(["itineraries.create"]);
    renderApp(LIST_PATH);
    expect(await screen.findByText(FORBIDDEN_MESSAGE)).toBeVisible();
    expect(recordedRequests.some((r) => new URL(r.url).pathname === HOTELS_PATH)).toBe(false);
  });

  it("offers New hotel only to a holder of hotels.create", async () => {
    server.use(...catalogHandlers());
    asUser(["hotels.view"]);
    renderApp(LIST_PATH);
    await screen.findByText("No hotel properties yet.");
    expect(screen.queryByRole("link", { name: "New hotel" })).not.toBeInTheDocument();
  });

  it("the list calls only the hotel endpoint, never the supplier or selection endpoints", async () => {
    server.use(...catalogHandlers());
    asUser(["hotels.view"]);
    renderApp(LIST_PATH);
    await screen.findByText("No hotel properties yet.");
    const paths = recordedRequests.map((r) => new URL(r.url).pathname);
    expect(paths).toContain(HOTELS_PATH);
    expect(paths.filter((p) => p.startsWith("/api/v1/catalog/selection"))).toEqual([]);
    expect(paths.filter((p) => p.includes("transport/vehicles"))).toEqual([]);
  });
});

describe("hotel properties: detail and lifecycle", () => {
  it("shows the record with its linked supplier, location, contact and internal notes", async () => {
    server.use(...catalogHandlers());
    asUser(OWNER_KEYS);
    renderApp(DETAIL_PATH);
    expect(await screen.findByRole("heading", { level: 1, name: "Sea View Resort" })).toBeVisible();
    const property = screen.getByRole("region", { name: "Property" });
    expect(property).toHaveTextContent("Sea View Resorts Pvt Ltd");
    expect(screen.getByRole("region", { name: "Internal notes" })).toHaveTextContent(
      "Ask for room 204 on early check-in.",
    );
    expect(screen.getByRole("region", { name: "Location" })).toHaveTextContent(
      "Calangute Beach Road",
    );
  });

  it("shows only the buttons the server allows", async () => {
    server.use(
      ...catalogHandlers([
        http.get(`${HOTELS_PATH}/:hotelId`, () =>
          HttpResponse.json(hotelDetail({ allowedActions: ["archive"] })),
        ),
      ]),
    );
    asUser(OWNER_KEYS);
    renderApp(DETAIL_PATH);
    await screen.findByRole("heading", { level: 1, name: "Sea View Resort" });
    expect(screen.getByRole("button", { name: "Archive" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Edit" })).not.toBeInTheDocument();
  });

  it("archives with a reason, then shows the change in place", async () => {
    let body: unknown;
    server.use(
      ...catalogHandlers([
        http.post(`${HOTELS_PATH}/:hotelId/archive`, async ({ request }) => {
          body = await request.json();
          return HttpResponse.json(hotelDetail({ archived: true, allowedActions: ["restore"] }));
        }),
      ]),
    );
    asUser(OWNER_KEYS);
    renderApp(DETAIL_PATH);
    await userEvent.click(await screen.findByRole("button", { name: "Archive" }));
    const dialog = await screen.findByRole("dialog", { name: "Archive hotel property" });
    await userEvent.type(within(dialog).getByLabelText("Reason"), "Closed for renovation");
    await userEvent.click(within(dialog).getByRole("button", { name: "Archive hotel property" }));

    expect(await screen.findByText("Hotel property archived.")).toBeVisible();
    expect(body).toEqual({ reason: "Closed for renovation" });
    expect(screen.getByText("Archived")).toBeVisible();
  });

  it("asks for a reason of at least five characters before archiving", async () => {
    server.use(...catalogHandlers());
    asUser(OWNER_KEYS);
    renderApp(DETAIL_PATH);
    await userEvent.click(await screen.findByRole("button", { name: "Archive" }));
    const dialog = await screen.findByRole("dialog", { name: "Archive hotel property" });
    await userEvent.type(within(dialog).getByLabelText("Reason"), "no");
    await userEvent.click(within(dialog).getByRole("button", { name: "Archive hotel property" }));
    expect(await within(dialog).findByText(/too small/i)).toBeVisible();
    expect(recordedRequests.some((r) => r.method === "POST")).toBe(false);
  });

  it("restores an archived hotel from the Restore button", async () => {
    let restored = false;
    server.use(
      ...catalogHandlers([
        http.get(`${HOTELS_PATH}/:hotelId`, () =>
          HttpResponse.json(hotelDetail({ archived: true, allowedActions: ["restore"] })),
        ),
        http.post(`${HOTELS_PATH}/:hotelId/restore`, () => {
          restored = true;
          return HttpResponse.json(hotelDetail({ allowedActions: ["edit", "archive"] }));
        }),
      ]),
    );
    asUser(OWNER_KEYS);
    renderApp(DETAIL_PATH);
    await userEvent.click(await screen.findByRole("button", { name: "Restore" }));
    const dialog = await screen.findByRole("dialog", { name: "Restore hotel property" });
    await userEvent.type(within(dialog).getByLabelText("Reason"), "Reopened after renovation");
    await userEvent.click(within(dialog).getByRole("button", { name: "Restore hotel property" }));
    expect(await screen.findByText("Hotel property restored.")).toBeVisible();
    expect(restored).toBe(true);
  });

  it("shows the server's already-archived rule in the dialog", async () => {
    server.use(
      ...catalogHandlers([
        http.post(`${HOTELS_PATH}/:hotelId/archive`, () =>
          problem(422, "BUSINESS_RULE_VIOLATION", {
            fieldErrors: [{ path: "", code: "already_archived", message: "Already archived." }],
          }),
        ),
      ]),
    );
    asUser(OWNER_KEYS);
    renderApp(DETAIL_PATH);
    await userEvent.click(await screen.findByRole("button", { name: "Archive" }));
    const dialog = await screen.findByRole("dialog", { name: "Archive hotel property" });
    await userEvent.type(within(dialog).getByLabelText("Reason"), "Duplicate record");
    await userEvent.click(within(dialog).getByRole("button", { name: "Archive hotel property" }));
    expect(await within(dialog).findByText("This record is already archived.")).toBeVisible();
  });

  it("shows the not-found view for a missing or out-of-scope hotel", async () => {
    server.use(
      ...catalogHandlers([http.get(`${HOTELS_PATH}/:hotelId`, () => problem(404, "NOT_FOUND"))]),
    );
    asUser(OWNER_KEYS);
    renderApp(DETAIL_PATH);
    expect(await screen.findByText(NOT_FOUND_MESSAGE)).toBeVisible();
  });
});

describe("hotel properties: create and edit", () => {
  const pickerSuppliers = () =>
    http.get(HOTEL_SUPPLIERS, () =>
      HttpResponse.json(
        supplierPage([supplierSummary({ id: SUPPLIER_HOTEL, name: "Sea View Resorts Pvt Ltd" })]),
      ),
    );

  it("offers only active hotel suppliers in the picker", async () => {
    server.use(...catalogHandlers([pickerSuppliers()]));
    asUser(OWNER_KEYS);
    renderApp(`${LIST_PATH}/new`);
    const picker = await screen.findByLabelText(/hotel supplier/i);
    await waitFor(() =>
      expect(
        within(picker).getByRole("option", { name: "Sea View Resorts Pvt Ltd" }),
      ).toBeInTheDocument(),
    );
    const pickerRequest = recordedRequests.find(
      (r) => r.method === "GET" && new URL(r.url).pathname === HOTEL_SUPPLIERS,
    );
    expect(new URL(pickerRequest?.url ?? "").searchParams.get("includeArchived")).toBe("false");
    expect(supplierPaths().some((p) => p.includes("transport"))).toBe(false);
  });

  it("asks for the supplier, name and city before anything is sent", async () => {
    server.use(...catalogHandlers());
    asUser(OWNER_KEYS);
    renderApp(`${LIST_PATH}/new`);
    await userEvent.click(await screen.findByRole("button", { name: "Create hotel" }));
    expect(await screen.findByText("Choose a supplier.")).toBeVisible();
    expect(screen.getByText("Enter the hotel name.")).toBeVisible();
    expect(screen.getByText("Enter the city.")).toBeVisible();
    expect(recordedRequests.some((r) => r.method === "POST")).toBe(false);
  });

  it("creates a hotel and opens its page", async () => {
    let body: unknown;
    server.use(
      ...catalogHandlers([
        pickerSuppliers(),
        http.post(HOTELS_PATH, async ({ request }) => {
          body = await request.json();
          return HttpResponse.json(hotelDetail(), { status: 201 });
        }),
      ]),
    );
    asUser(OWNER_KEYS);
    const { router } = renderApp(`${LIST_PATH}/new`);
    const picker = await screen.findByLabelText(/hotel supplier/i);
    await waitFor(() =>
      expect(
        within(picker).getByRole("option", { name: "Sea View Resorts Pvt Ltd" }),
      ).toBeInTheDocument(),
    );
    await userEvent.selectOptions(picker, SUPPLIER_HOTEL);
    await userEvent.type(screen.getByLabelText(/hotel name/i), "Sea View Resort");
    await userEvent.type(screen.getByLabelText(/^city/i), "Goa");
    await userEvent.click(screen.getByRole("checkbox", { name: "Breakfast (CP)" }));
    await userEvent.click(screen.getByRole("button", { name: "Create hotel" }));

    await waitFor(() => expect(router.state.location.pathname).toBe(DETAIL_PATH));
    expect(body).toEqual({
      supplierId: SUPPLIER_HOTEL,
      name: "Sea View Resort",
      city: "Goa",
      country: "IN",
      amenities: [],
      mealPlans: ["CP"],
    });
  });

  it("shows a server field error on the field it belongs to, with the contract's copy", async () => {
    server.use(
      ...catalogHandlers([
        pickerSuppliers(),
        http.post(HOTELS_PATH, () =>
          problem(400, "VALIDATION_FAILED", {
            fieldErrors: [
              { path: "supplierId", code: "supplier_not_available", message: "Not available." },
            ],
          }),
        ),
      ]),
    );
    asUser(OWNER_KEYS);
    renderApp(`${LIST_PATH}/new`);
    const picker = await screen.findByLabelText(/hotel supplier/i);
    await waitFor(() =>
      expect(
        within(picker).getByRole("option", { name: "Sea View Resorts Pvt Ltd" }),
      ).toBeInTheDocument(),
    );
    await userEvent.selectOptions(picker, SUPPLIER_HOTEL);
    await userEvent.type(screen.getByLabelText(/hotel name/i), "Sea View Resort");
    await userEvent.type(screen.getByLabelText(/^city/i), "Goa");
    await userEvent.click(screen.getByRole("button", { name: "Create hotel" }));
    expect(
      await screen.findByText(/Choose an active supplier of this type that you can see/),
    ).toBeVisible();
    expect(screen.getByLabelText(/hotel supplier/i)).toHaveAttribute("aria-invalid", "true");
  });

  it("sends only the changed field, with the version the form opened with", async () => {
    let body: unknown;
    server.use(
      ...catalogHandlers([
        http.patch(`${HOTELS_PATH}/:hotelId`, async ({ request }) => {
          body = await request.json();
          return HttpResponse.json(hotelDetail({ name: "Sea View Grand", version: 4 }));
        }),
      ]),
    );
    asUser(OWNER_KEYS);
    renderApp(EDIT_PATH);
    const name = await screen.findByLabelText(/hotel name/i);
    await userEvent.clear(name);
    await userEvent.type(name, "Sea View Grand");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(body).toEqual({ expectedVersion: 3, name: "Sea View Grand" }));
  });

  it("on a version conflict tells the user and reloads the latest version on request", async () => {
    let detailCalls = 0;
    server.use(
      ...catalogHandlers([
        http.get(`${HOTELS_PATH}/:hotelId`, () => {
          detailCalls += 1;
          return HttpResponse.json(hotelDetail({ version: detailCalls === 1 ? 3 : 4 }));
        }),
        http.patch(`${HOTELS_PATH}/:hotelId`, () => problem(409, "VERSION_CONFLICT")),
      ]),
    );
    asUser(OWNER_KEYS);
    renderApp(EDIT_PATH);
    const name = await screen.findByLabelText(/hotel name/i);
    await userEvent.clear(name);
    await userEvent.type(name, "Sea View Grand");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(CATALOG_VERSION_CONFLICT_MESSAGE)).toBeVisible();
    const before = detailCalls;
    await userEvent.click(screen.getByRole("button", { name: "Reload latest version" }));
    await waitFor(() => expect(detailCalls).toBeGreaterThan(before));
  });

  it("an archived hotel opens for reading, with no edit form", async () => {
    server.use(
      ...catalogHandlers([
        http.get(`${HOTELS_PATH}/:hotelId`, () =>
          HttpResponse.json(hotelDetail({ archived: true, allowedActions: ["restore"] })),
        ),
      ]),
    );
    asUser(OWNER_KEYS);
    renderApp(EDIT_PATH);
    expect(await screen.findByText(CATALOG_ARCHIVED_MESSAGE)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save changes" })).not.toBeInTheDocument();
  });

  it("without hotels.create the new-hotel route is the denied view", async () => {
    server.use(...catalogHandlers());
    asUser(["hotels.view"]);
    renderApp(`${LIST_PATH}/new`);
    expect(await screen.findByText(FORBIDDEN_MESSAGE)).toBeVisible();
  });
});
