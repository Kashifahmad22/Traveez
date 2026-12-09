import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { FORBIDDEN_MESSAGE } from "@/components/states/forbidden-state";
import { NOT_FOUND_MESSAGE } from "@/components/states/not-found-state";
import { makeGrantedUser } from "@/test/fixtures";
import {
  VEHICLE_ID,
  VENDOR_ID,
  vehicleDetail,
  vehiclePage,
  vehicleSummary,
} from "@/test/catalog-fixtures";
import { VEHICLES_PATH, catalogHandlers } from "@/test/msw/catalog-handlers";
import { recordedRequests } from "@/test/msw/handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { supplierPage, supplierSummary } from "@/test/supplier-fixtures";
import { renderApp } from "@/test/render-app";
import { CATALOG_VERSION_CONFLICT_MESSAGE } from "../messages";

vi.setConfig({ testTimeout: 20_000 });
registerMswLifecycle();

const ME = "/api/v1/me";
const TRANSPORT_VENDORS = "/api/v1/transport/vendors";
const LIST_PATH = "/catalog/vehicles";
const DETAIL_PATH = `${LIST_PATH}/${VEHICLE_ID}`;
const EDIT_PATH = `${DETAIL_PATH}/edit`;
const OWNER_KEYS = ["transport.view", "transport.create", "transport.edit", "transport.delete"];

function asUser(keys: string[]) {
  server.use(http.get(ME, () => HttpResponse.json(makeGrantedUser(keys))));
}

function lastListQuery(): URLSearchParams | undefined {
  const last = recordedRequests
    .filter((r) => r.method === "GET" && new URL(r.url).pathname === VEHICLES_PATH)
    .at(-1);
  return last ? new URL(last.url).searchParams : undefined;
}

const vendorPicker = () =>
  http.get(TRANSPORT_VENDORS, () =>
    HttpResponse.json(
      supplierPage([supplierSummary({ id: VENDOR_ID, name: "Rapid Cabs", category: "TRANSPORT" })]),
    ),
  );

describe("vehicles: list", () => {
  it("shows each vehicle with vendor, type, seats, base city and status", async () => {
    server.use(
      ...catalogHandlers([
        http.get(VEHICLES_PATH, () =>
          HttpResponse.json(
            vehiclePage(
              [
                vehicleSummary(),
                vehicleSummary({
                  id: "01970000-0000-7000-8000-000000008102",
                  name: "Tempo",
                  vehicleType: "TEMPO_TRAVELLER",
                  seats: 12,
                  archived: true,
                }),
              ],
              2,
            ),
          ),
        ),
      ]),
    );
    asUser(["transport.view"]);
    renderApp(LIST_PATH);
    expect(await screen.findByRole("heading", { level: 1, name: "Vehicles" })).toBeVisible();
    const row = (await screen.findByRole("link", { name: "Toyota Innova Crysta" })).closest("tr");
    expect(row).toHaveTextContent("Rapid Cabs");
    expect(row).toHaveTextContent("MUV");
    expect(row).toHaveTextContent("Jaipur");
    expect(row).toHaveTextContent("Active");
    expect(screen.getByRole("link", { name: "Tempo" }).closest("tr")).toHaveTextContent("12");
    expect(screen.getByText("Showing 1–2 of 2")).toBeVisible();
  });

  it("sends the type and minimum-seat filters to the API", async () => {
    server.use(...catalogHandlers());
    asUser(["transport.view"]);
    renderApp(`${LIST_PATH}?type=BUS&seats=20`);
    expect(await screen.findByText("No vehicles match these filters.")).toBeVisible();
    expect(lastListQuery()?.get("vehicleType")).toBe("BUS");
    expect(lastListQuery()?.get("minSeats")).toBe("20");
  });

  it("says there are no vehicles yet when the list is empty", async () => {
    server.use(...catalogHandlers());
    asUser(["transport.view"]);
    renderApp(LIST_PATH);
    expect(await screen.findByText("No vehicles yet.")).toBeVisible();
  });

  it("shows the denied view when the list answers 403", async () => {
    server.use(
      ...catalogHandlers([
        http.get(VEHICLES_PATH, () =>
          problem(403, "FORBIDDEN", { requiredPermission: "transport.view" }),
        ),
      ]),
    );
    asUser(["transport.view"]);
    renderApp(LIST_PATH);
    expect(await screen.findByText(FORBIDDEN_MESSAGE)).toBeVisible();
  });

  it("without transport.view shows the denied view and makes no vehicle call", async () => {
    server.use(...catalogHandlers());
    asUser(["hotels.view"]);
    renderApp(LIST_PATH);
    expect(await screen.findByText(FORBIDDEN_MESSAGE)).toBeVisible();
    expect(recordedRequests.some((r) => new URL(r.url).pathname === VEHICLES_PATH)).toBe(false);
  });

  it("a hotel-only employee cannot open a vehicle's detail either", async () => {
    server.use(...catalogHandlers());
    asUser(["hotels.view"]);
    renderApp(DETAIL_PATH);
    expect(await screen.findByText(FORBIDDEN_MESSAGE)).toBeVisible();
  });
});

describe("vehicles: detail and lifecycle", () => {
  it("shows the vehicle with its vendor and operational details", async () => {
    server.use(...catalogHandlers());
    asUser(OWNER_KEYS);
    renderApp(DETAIL_PATH);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Toyota Innova Crysta" }),
    ).toBeVisible();
    expect(screen.getByRole("region", { name: "Vehicle" })).toHaveTextContent("Rapid Cabs");
    expect(screen.getByRole("region", { name: "Operation" })).toHaveTextContent("Jaipur, Udaipur");
    expect(screen.getByRole("region", { name: "Operational details" })).toHaveTextContent(
      "RJ14CX1234",
    );
  });

  it("archives a vehicle with a reason", async () => {
    let body: unknown;
    server.use(
      ...catalogHandlers([
        http.post(`${VEHICLES_PATH}/:vehicleId/archive`, async ({ request }) => {
          body = await request.json();
          return HttpResponse.json(vehicleDetail({ archived: true, allowedActions: ["restore"] }));
        }),
      ]),
    );
    asUser(OWNER_KEYS);
    renderApp(DETAIL_PATH);
    await userEvent.click(await screen.findByRole("button", { name: "Archive" }));
    const dialog = await screen.findByRole("dialog", { name: "Archive vehicle" });
    await userEvent.type(within(dialog).getByLabelText("Reason"), "Sold to another operator");
    await userEvent.click(within(dialog).getByRole("button", { name: "Archive vehicle" }));
    expect(await screen.findByText("Vehicle archived.")).toBeVisible();
    expect(body).toEqual({ reason: "Sold to another operator" });
  });

  it("shows the not-found view for a missing vehicle", async () => {
    server.use(
      ...catalogHandlers([
        http.get(`${VEHICLES_PATH}/:vehicleId`, () => problem(404, "NOT_FOUND")),
      ]),
    );
    asUser(OWNER_KEYS);
    renderApp(DETAIL_PATH);
    expect(await screen.findByText(NOT_FOUND_MESSAGE)).toBeVisible();
  });
});

describe("vehicles: create and edit", () => {
  it("asks for the required fields before anything is sent", async () => {
    server.use(...catalogHandlers([vendorPicker()]));
    asUser(OWNER_KEYS);
    renderApp(`${LIST_PATH}/new`);
    await userEvent.click(await screen.findByRole("button", { name: "Create vehicle" }));
    expect(await screen.findByText("Choose a transport vendor.")).toBeVisible();
    expect(screen.getByText("Enter the vehicle name.")).toBeVisible();
    expect(screen.getByText("Choose a vehicle type.")).toBeVisible();
    expect(screen.getByText("Enter the number of seats, as a whole number.")).toBeVisible();
    expect(screen.getByText("Enter the base city.")).toBeVisible();
    expect(recordedRequests.some((r) => r.method === "POST")).toBe(false);
  });

  it("picks a vendor from the transport list and creates the vehicle", async () => {
    let body: unknown;
    server.use(
      ...catalogHandlers([
        vendorPicker(),
        http.post(VEHICLES_PATH, async ({ request }) => {
          body = await request.json();
          return HttpResponse.json(vehicleDetail(), { status: 201 });
        }),
      ]),
    );
    asUser(OWNER_KEYS);
    const { router } = renderApp(`${LIST_PATH}/new`);
    const vendor = await screen.findByLabelText(/transport vendor/i);
    await waitFor(() =>
      expect(within(vendor).getByRole("option", { name: "Rapid Cabs" })).toBeInTheDocument(),
    );
    await userEvent.selectOptions(vendor, VENDOR_ID);
    await userEvent.type(screen.getByLabelText(/vehicle name/i), "Toyota Innova Crysta");
    await userEvent.selectOptions(screen.getByLabelText(/vehicle type/i), "MUV");
    await userEvent.type(screen.getByLabelText(/^seats/i), "7");
    await userEvent.type(screen.getByLabelText(/base city/i), "Jaipur");
    await userEvent.click(screen.getByRole("button", { name: "Create vehicle" }));

    await waitFor(() => expect(router.state.location.pathname).toBe(DETAIL_PATH));
    expect(body).toEqual({
      supplierId: VENDOR_ID,
      name: "Toyota Innova Crysta",
      vehicleType: "MUV",
      seats: 7,
      airConditioned: true,
      baseCity: "Jaipur",
      operatingCities: [],
    });
    const picker = recordedRequests.find(
      (r) => r.method === "GET" && new URL(r.url).pathname === TRANSPORT_VENDORS,
    );
    expect(picker).toBeDefined();
    expect(
      recordedRequests.some((r) => new URL(r.url).pathname === "/api/v1/hotel-suppliers"),
    ).toBe(false);
  });

  it("maps a supplier_not_available server error onto the vendor field", async () => {
    server.use(
      ...catalogHandlers([
        vendorPicker(),
        http.post(VEHICLES_PATH, () =>
          problem(400, "VALIDATION_FAILED", {
            fieldErrors: [{ path: "supplierId", code: "supplier_not_available", message: "x" }],
          }),
        ),
      ]),
    );
    asUser(OWNER_KEYS);
    renderApp(`${LIST_PATH}/new`);
    const vendor = await screen.findByLabelText(/transport vendor/i);
    await waitFor(() =>
      expect(within(vendor).getByRole("option", { name: "Rapid Cabs" })).toBeInTheDocument(),
    );
    await userEvent.selectOptions(vendor, VENDOR_ID);
    await userEvent.type(screen.getByLabelText(/vehicle name/i), "Innova");
    await userEvent.selectOptions(screen.getByLabelText(/vehicle type/i), "MUV");
    await userEvent.type(screen.getByLabelText(/^seats/i), "7");
    await userEvent.type(screen.getByLabelText(/base city/i), "Jaipur");
    await userEvent.click(screen.getByRole("button", { name: "Create vehicle" }));
    expect(await screen.findByText(/Choose an active supplier of this type/)).toBeVisible();
  });

  it("sends only the changed field with the version the form opened with", async () => {
    let body: unknown;
    server.use(
      ...catalogHandlers([
        http.patch(`${VEHICLES_PATH}/:vehicleId`, async ({ request }) => {
          body = await request.json();
          return HttpResponse.json(vehicleDetail({ seats: 8, version: 3 }));
        }),
      ]),
    );
    asUser(OWNER_KEYS);
    renderApp(EDIT_PATH);
    const seats = await screen.findByLabelText(/^seats/i);
    await userEvent.clear(seats);
    await userEvent.type(seats, "8");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(body).toEqual({ expectedVersion: 2, seats: 8 }));
  });

  it("on a version conflict shows the reload prompt", async () => {
    server.use(
      ...catalogHandlers([
        http.patch(`${VEHICLES_PATH}/:vehicleId`, () => problem(409, "VERSION_CONFLICT")),
      ]),
    );
    asUser(OWNER_KEYS);
    renderApp(EDIT_PATH);
    const name = await screen.findByLabelText(/vehicle name/i);
    await userEvent.clear(name);
    await userEvent.type(name, "Innova Crysta");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(CATALOG_VERSION_CONFLICT_MESSAGE)).toBeVisible();
    expect(screen.getByRole("button", { name: "Reload latest version" })).toBeVisible();
  });

  it("without transport.create the new-vehicle route is the denied view", async () => {
    server.use(...catalogHandlers());
    asUser(["transport.view"]);
    renderApp(`${LIST_PATH}/new`);
    expect(await screen.findByText(FORBIDDEN_MESSAGE)).toBeVisible();
  });

  it("the vehicle edit form keeps the vendor and details the record already has", async () => {
    server.use(...catalogHandlers([vendorPicker()]));
    asUser(OWNER_KEYS);
    renderApp(EDIT_PATH);
    expect(await screen.findByLabelText(/vehicle name/i)).toHaveValue("Toyota Innova Crysta");
    expect(screen.getByLabelText(/transport vendor/i)).toHaveValue(VENDOR_ID);
    expect(screen.getByLabelText(/registration number/i)).toHaveValue("RJ14CX1234");
  });
});
