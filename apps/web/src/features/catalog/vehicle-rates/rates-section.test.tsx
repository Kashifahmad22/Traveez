import { configure, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse, type HttpHandler } from "msw";
import { describe, expect, it } from "vitest";
import { makeGrantedUser } from "@/test/fixtures";
import { VEHICLE_ID, vehicleDetail } from "@/test/catalog-fixtures";
import { TRANSPORT_RATE_ID, transportRate } from "@/test/transport-rates-fixtures";
import { catalogHandlers } from "@/test/msw/catalog-handlers";
import { recordedRequests } from "@/test/msw/handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { FORBIDDEN_CHANGE_MESSAGE } from "@/features/admin/api-messages";

configure({ asyncUtilTimeout: 5000 });
registerMswLifecycle();

const ME = "/api/v1/me";
const RATES_PATH = `/api/v1/transport/vehicles/${VEHICLE_ID}/rates`;
const RATE_PREFIX = `/api/v1/transport-rates/${TRANSPORT_RATE_ID}`;
const DETAIL_RATES = `/catalog/vehicles/${VEHICLE_ID}?tab=rates`;

/** Overrides go first: server.use prepends, so the defaults are registered after them. */
function asRatesUser(overrides: HttpHandler[] = [], keys = ["transport.view", "transport.edit"]) {
  server.use(
    ...overrides,
    ...catalogHandlers([
      http.get(`/api/v1/transport/vehicles/${VEHICLE_ID}`, () =>
        HttpResponse.json(vehicleDetail()),
      ),
    ]),
    http.get(ME, () =>
      HttpResponse.json(
        makeGrantedUser(keys, { sensitive: ["sensitive.transport_costs"] as never }),
      ),
    ),
  );
}

async function openAddRate() {
  await userEvent.click(await screen.findByRole("button", { name: "Add rate" }));
  return screen.findByRole("dialog", { name: "Add rate" });
}

/** The first words of the rate_overlap copy in messages.ts. */
const OVERLAP_COPY = /This rate overlaps another active rate for this vehicle/;

describe("transport rates tab: basis-dependent fields and payloads", () => {
  it("a transfer shows From and To, sends both places and no km fields", async () => {
    let body: Record<string, unknown> | undefined;
    asRatesUser([
      http.post(RATES_PATH, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(transportRate({ basis: "PER_TRANSFER" }), { status: 201 });
      }),
    ]);
    renderApp(DETAIL_RATES);

    const dialog = await openAddRate();
    expect(within(dialog).queryByRole("textbox", { name: "From" })).not.toBeInTheDocument();
    await userEvent.selectOptions(
      within(dialog).getByRole("combobox", { name: "Basis" }),
      "PER_TRANSFER",
    );
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Airport transfer");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "From" }), "Jaipur airport");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "To" }), "Udaipur");
    expect(within(dialog).queryByRole("textbox", { name: "Km included" })).not.toBeInTheDocument();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Amount" }), "4,500");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save rate" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Rate added.");
    expect(body).toMatchObject({
      basis: "PER_TRANSFER",
      name: "Airport transfer",
      routeFrom: "Jaipur airport",
      routeTo: "Udaipur",
      amountMinor: "450000",
      includedKm: null,
      extraKmMinor: null,
      minKmPerDay: null,
      charges: [],
      taxInclusive: false,
    });
  });

  it("a per-km rate shows the minimum km per day, and sends no route", async () => {
    let body: Record<string, unknown> | undefined;
    asRatesUser([
      http.post(RATES_PATH, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(transportRate({ basis: "PER_KM" }), { status: 201 });
      }),
    ]);
    renderApp(DETAIL_RATES);

    const dialog = await openAddRate();
    await userEvent.selectOptions(
      within(dialog).getByRole("combobox", { name: "Basis" }),
      "PER_KM",
    );
    expect(within(dialog).queryByRole("textbox", { name: "From" })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("textbox", { name: "Km included" })).not.toBeInTheDocument();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Outstation");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Amount" }), "14.50");
    await userEvent.type(
      within(dialog).getByRole("textbox", { name: "Minimum km per day" }),
      "250",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Save rate" }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body).toMatchObject({
      basis: "PER_KM",
      amountMinor: "1450",
      minKmPerDay: 250,
      routeFrom: null,
      routeTo: null,
      includedKm: null,
    });
  });

  it("a transfer without its To place is refused on the field, and nothing is sent", async () => {
    let posted = false;
    asRatesUser([
      http.post(RATES_PATH, () => {
        posted = true;
        return HttpResponse.json(transportRate(), { status: 201 });
      }),
    ]);
    renderApp(DETAIL_RATES);

    const dialog = await openAddRate();
    await userEvent.selectOptions(
      within(dialog).getByRole("combobox", { name: "Basis" }),
      "PER_TRANSFER",
    );
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Airport transfer");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "From" }), "Jaipur airport");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Amount" }), "4500");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save rate" }));

    expect(await within(dialog).findByText("Enter where the transfer ends.")).toBeVisible();
    expect(posted).toBe(false);
  });
});

describe("transport rates tab: extra charges", () => {
  it("an at-actuals charge has no amount field and sends amountMinor null", async () => {
    let body: Record<string, unknown> | undefined;
    asRatesUser([
      http.post(RATES_PATH, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(transportRate(), { status: 201 });
      }),
    ]);
    renderApp(DETAIL_RATES);

    const dialog = await openAddRate();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Winter local");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Amount" }), "3500");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add charge" }));
    const group = within(dialog).getByRole("group", { name: "Charge 1" });
    await userEvent.selectOptions(
      within(group).getByRole("combobox", { name: "Charge type" }),
      "TOLL",
    );
    await userEvent.selectOptions(
      within(group).getByRole("combobox", { name: "Charge basis" }),
      "AT_ACTUALS",
    );
    expect(within(group).queryByRole("textbox", { name: "Charge amount" })).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save rate" }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body?.charges).toEqual([{ type: "TOLL", basis: "AT_ACTUALS", amountMinor: null }]);
  });

  it("adds and removes charge rows, and stops adding at 6 (one per charge type)", async () => {
    asRatesUser();
    renderApp(DETAIL_RATES);

    const dialog = await openAddRate();
    const add = within(dialog).getByRole("button", { name: "Add charge" });
    for (let i = 0; i < 6; i += 1) await userEvent.click(add);
    expect(within(dialog).getAllByRole("group", { name: /^Charge \d+$/ })).toHaveLength(6);
    expect(add).toBeDisabled();

    await userEvent.click(within(dialog).getByRole("button", { name: "Remove charge 1" }));
    expect(within(dialog).getAllByRole("group", { name: /^Charge \d+$/ })).toHaveLength(5);
    expect(add).toBeEnabled();
  });

  it("an Other charge asks for its name, which is the only charge label sent", async () => {
    let body: Record<string, unknown> | undefined;
    asRatesUser([
      http.post(RATES_PATH, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(transportRate(), { status: 201 });
      }),
    ]);
    renderApp(DETAIL_RATES);

    const dialog = await openAddRate();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Winter local");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Amount" }), "3500");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add charge" }));
    const group = within(dialog).getByRole("group", { name: "Charge 1" });
    await userEvent.selectOptions(
      within(group).getByRole("combobox", { name: "Charge type" }),
      "OTHER",
    );
    await userEvent.type(within(group).getByRole("textbox", { name: "Charge amount" }), "250");
    await userEvent.type(within(group).getByRole("textbox", { name: "Charge name" }), "Entry fee");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save rate" }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body?.charges).toEqual([
      { type: "OTHER", basis: "PER_DAY", amountMinor: "25000", label: "Entry fee" },
    ]);
  });
});

describe("transport rates tab: revise, retire and history", () => {
  it("revise starts from the row and sends expectedVersion, the reason and the whole rate", async () => {
    let body: Record<string, unknown> | undefined;
    asRatesUser([
      http.post(`${RATE_PREFIX}/revise`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(transportRate({ version: 2 }), { status: 201 });
      }),
    ]);
    renderApp(DETAIL_RATES);

    await userEvent.click(await screen.findByRole("button", { name: "Revise Winter local" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Revise rate for Winter local",
    });
    expect(within(dialog).getByRole("textbox", { name: "Amount" })).toHaveValue("3500.00");
    expect(within(dialog).getByRole("textbox", { name: "Km included" })).toHaveValue("80");
    expect(within(dialog).getByRole("textbox", { name: "Extra km price" })).toHaveValue("12.00");
    expect(within(dialog).getByRole("checkbox", { name: "Monday" })).toBeChecked();

    await userEvent.type(
      within(dialog).getByRole("textbox", { name: "Reason for the change" }),
      "Vendor sent a new card",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Save revision" }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body).toMatchObject({
      expectedVersion: 1,
      reason: "Vendor sent a new card",
      rate: {
        basis: "PER_DAY",
        name: "Winter local",
        amountMinor: "350000",
        includedKm: 80,
        extraKmMinor: "1200",
        charges: [
          { type: "DRIVER_ALLOWANCE", basis: "PER_DAY", amountMinor: "30000" },
          { type: "TOLL", basis: "AT_ACTUALS", amountMinor: null },
        ],
      },
    });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Rate revised. The earlier rate is kept in its history.",
    );
  });

  it("retire needs a reason and sends expectedVersion with it", async () => {
    let body: Record<string, unknown> | undefined;
    asRatesUser([
      http.post(`${RATE_PREFIX}/retire`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(transportRate({ status: "RETIRED", version: 2 }));
      }),
    ]);
    renderApp(DETAIL_RATES);

    await userEvent.click(await screen.findByRole("button", { name: "Retire Winter local" }));
    const dialog = await screen.findByRole("dialog", { name: "Retire rate" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Retire rate" }));
    await waitFor(() =>
      expect(within(dialog).getByLabelText("Reason")).toHaveAttribute("aria-invalid", "true"),
    );
    expect(body).toBeUndefined();

    await userEvent.type(within(dialog).getByLabelText("Reason"), "Vendor withdrew the card");
    await userEvent.click(within(dialog).getByRole("button", { name: "Retire rate" }));

    expect(await screen.findByText("Rate retired.")).toBeVisible();
    expect(body).toEqual({ expectedVersion: 1, reason: "Vendor withdrew the card" });
  });

  it("history lists the revision chain oldest first", async () => {
    asRatesUser();
    renderApp(DETAIL_RATES);

    await userEvent.click(await screen.findByRole("button", { name: "History for Winter local" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Rate history: Winter local, Per day",
    });
    expect(await within(dialog).findByText("Version 1")).toBeVisible();
    expect(within(dialog).getByText("Superseded")).toBeVisible();
  });
});

describe("transport rates tab: messages", () => {
  it("maps a rate_overlap refusal to its message and keeps the dialog open", async () => {
    asRatesUser([
      http.post(RATES_PATH, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "rate", code: "rate_overlap", message: "overlap" }],
        }),
      ),
    ]);
    renderApp(DETAIL_RATES);

    const dialog = await openAddRate();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Winter local");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Amount" }), "3500");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save rate" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(OVERLAP_COPY);
    expect(screen.getByRole("dialog", { name: "Add rate" })).toBeVisible();
  });

  it("a 403 uses the standard permission message", async () => {
    asRatesUser([
      http.post(RATES_PATH, () =>
        problem(403, "FORBIDDEN", { requiredPermission: "sensitive.transport_costs" }),
      ),
    ]);
    renderApp(DETAIL_RATES);

    const dialog = await openAddRate();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Winter local");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Amount" }), "3500");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save rate" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(FORBIDDEN_CHANGE_MESSAGE);
  });

  it("offers no add, revise or retire control without transport.edit", async () => {
    asRatesUser([], ["transport.view"]);
    renderApp(DETAIL_RATES);

    expect(await screen.findByRole("table")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Add rate" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Revise / })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Retire / })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "History for Winter local" })).toBeVisible();
    expect(recordedRequests.some((r) => r.method === "POST")).toBe(false);
  });
});
