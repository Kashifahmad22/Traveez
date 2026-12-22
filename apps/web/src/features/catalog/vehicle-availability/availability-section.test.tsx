import { configure, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse, type HttpHandler } from "msw";
import { describe, expect, it } from "vitest";
import { makeGrantedUser } from "@/test/fixtures";
import { VEHICLE_ID, vehicleDetail } from "@/test/catalog-fixtures";
import { VEHICLE_PERIOD_ID, vehicleAvailabilityPeriod } from "@/test/transport-rates-fixtures";
import { catalogHandlers } from "@/test/msw/catalog-handlers";
import { recordedRequests } from "@/test/msw/handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { addDays, todayIst } from "../shared/date-window";
import { CATALOG_ARCHIVED_MESSAGE } from "../messages";

configure({ asyncUtilTimeout: 5000 });
registerMswLifecycle();

const ME = "/api/v1/me";
const DETAIL_AVAILABILITY = `/catalog/vehicles/${VEHICLE_ID}?tab=availability`;
const AVAILABILITY_PATH = `/api/v1/transport/vehicles/${VEHICLE_ID}/availability`;

/** Edit controls need transport.edit and an edit action on the vehicle. */
function asUser(
  overrides: HttpHandler[] = [],
  keys: string[] = ["transport.view", "transport.edit"],
) {
  server.use(
    ...overrides,
    ...catalogHandlers([
      http.get(`/api/v1/transport/vehicles/${VEHICLE_ID}`, () =>
        HttpResponse.json(vehicleDetail()),
      ),
    ]),
    http.get(ME, () => HttpResponse.json(makeGrantedUser(keys))),
  );
}

describe("vehicle availability tab", () => {
  it("adds an unavailable period with a note and says so", async () => {
    let body: unknown;
    asUser([
      http.post(AVAILABILITY_PATH, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(vehicleAvailabilityPeriod(), { status: 201 });
      }),
    ]);
    renderApp(DETAIL_AVAILABILITY);

    await userEvent.click(await screen.findByRole("button", { name: "Add period" }));
    const dialog = await screen.findByRole("dialog", { name: "Add availability period" });
    await userEvent.selectOptions(
      within(dialog).getByRole("combobox", { name: "Status" }),
      "ON_REQUEST",
    );
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Note" }), "Wedding block");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save period" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Availability period added.");
    expect(body).toEqual({
      dateFrom: todayIst(),
      dateTo: addDays(todayIst(), 29),
      status: "ON_REQUEST",
      note: "Wedding block",
    });
  });

  it("offers the three statuses under their names", async () => {
    asUser();
    renderApp(DETAIL_AVAILABILITY);

    await userEvent.click(await screen.findByRole("button", { name: "Add period" }));
    const dialog = await screen.findByRole("dialog", { name: "Add availability period" });
    const status = within(dialog).getByRole("combobox", { name: "Status" });
    expect(
      within(status)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Available", "On request", "Unavailable"]);
  });

  it("refuses a last date before the first without calling the API", async () => {
    let posted = false;
    asUser([
      http.post(AVAILABILITY_PATH, () => {
        posted = true;
        return HttpResponse.json(vehicleAvailabilityPeriod(), { status: 201 });
      }),
    ]);
    renderApp(DETAIL_AVAILABILITY);

    await userEvent.click(await screen.findByRole("button", { name: "Add period" }));
    const dialog = await screen.findByRole("dialog", { name: "Add availability period" });
    fireEvent.change(within(dialog).getByLabelText(/Last date/), {
      target: { value: "2020-01-01" },
    });
    await userEvent.click(within(dialog).getByRole("button", { name: "Save period" }));

    expect(await within(dialog).findByText("dateTo must be on or after dateFrom")).toBeVisible();
    expect(posted).toBe(false);
  });

  it("shows the archived copy when the vehicle refuses a period (422 record_archived)", async () => {
    asUser([
      http.post(AVAILABILITY_PATH, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "vehicle", code: "record_archived", message: "archived" }],
        }),
      ),
    ]);
    renderApp(DETAIL_AVAILABILITY);

    await userEvent.click(await screen.findByRole("button", { name: "Add period" }));
    const dialog = await screen.findByRole("dialog", { name: "Add availability period" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Save period" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(CATALOG_ARCHIVED_MESSAGE);
  });

  it("removes a period after a confirmation, then reloads the range", async () => {
    asUser([
      http.get(AVAILABILITY_PATH, () =>
        HttpResponse.json({ items: [vehicleAvailabilityPeriod()] }),
      ),
      http.post(`/api/v1/transport-availability/${VEHICLE_PERIOD_ID}/remove`, () =>
        HttpResponse.json({ ok: true }),
      ),
    ]);
    renderApp(DETAIL_AVAILABILITY);

    await userEvent.click(
      await screen.findByRole("button", { name: "Remove period from 20 Dec 2026" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Remove availability period" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove period" }));

    expect(await screen.findByText("Availability period removed.")).toBeVisible();
    await waitFor(() =>
      expect(
        recordedRequests.some(
          (r) =>
            r.method === "POST" &&
            r.url.endsWith(`/transport-availability/${VEHICLE_PERIOD_ID}/remove`),
        ),
      ).toBe(true),
    );
  });

  it("offers no add or remove control without transport.edit", async () => {
    asUser(
      [
        http.get(AVAILABILITY_PATH, () =>
          HttpResponse.json({ items: [vehicleAvailabilityPeriod()] }),
        ),
      ],
      ["transport.view"],
    );
    renderApp(DETAIL_AVAILABILITY);

    expect(await screen.findByRole("table")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Add period" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Remove period from/ })).not.toBeInTheDocument();
  });
});
