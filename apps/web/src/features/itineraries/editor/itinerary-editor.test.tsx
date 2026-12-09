import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import { FORBIDDEN_MESSAGE } from "@/components/states/forbidden-state";
import { HOTEL_ID, hotelSelection, selectionPage, VEHICLE_ID } from "@/test/catalog-fixtures";
import { catalogHandlers, SELECTION_HOTELS } from "@/test/msw/catalog-handlers";
import { problem } from "@/test/msw/problems";
import { recordedRequests } from "@/test/msw/handlers";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { ITINERARIES_URL, itineraryDefaultHandlers } from "@/test/msw/itinerary-handlers";
import { renderApp } from "@/test/render-app";
import { ITINERARY_ONE, itineraryDays, itineraryDetail } from "@/test/itinerary-fixtures";
import { itineraryEditorPath } from "../paths";

registerMswLifecycle();

// The editor's own requests (detail, writes, option list) use the empty ENG-2 defaults unless a test overrides them.
beforeEach(() => {
  server.use(...itineraryDefaultHandlers());
});

const EDITOR = itineraryEditorPath(ITINERARY_ONE);
const DETAIL_URL = `${ITINERARIES_URL}/${ITINERARY_ONE}`;
const DAYS_URL = `${DETAIL_URL}/days`;
const HEADING = "Option A – Goa weekend";

async function openEditor() {
  renderApp(EDITOR);
  return screen.findByRole("heading", { level: 1, name: HEADING });
}

/** Captures the JSON body of the next request to a URL and answers it with the given response. */
function capture(method: "patch" | "put" | "post", url: string, respond: () => Response) {
  const seen: { body: Record<string, unknown> | undefined } = { body: undefined };
  const handler = http[method](url, async ({ request }) => {
    seen.body = (await request.json()) as Record<string, unknown>;
    return respond();
  });
  server.use(handler);
  return seen;
}

describe("itinerary editor: header", () => {
  it("saves the header with PATCH, the expected version and every header field", async () => {
    const user = userEvent.setup();
    await openEditor();
    const save = screen.getByRole("button", { name: "Save option details" });
    expect(save).toBeDisabled();
    const seen = capture("patch", DETAIL_URL, () =>
      HttpResponse.json(itineraryDetail({ title: "Goa long weekend", version: 4 })),
    );

    const title = screen.getByLabelText("Option title");
    await user.clear(title);
    await user.type(title, "Goa long weekend");
    await user.click(save);

    await waitFor(() => expect(seen.body).toBeDefined());
    expect(seen.body).toEqual({
      expectedVersion: 3,
      title: "Goa long weekend",
      destinations: ["Goa"],
      travelStart: "2027-03-10",
      travelEnd: "2027-03-14",
      nights: 4,
      adults: 2,
      childAges: [7],
      infants: 0,
      summary: null,
      inclusions: ["Breakfast"],
      exclusions: [],
    });
    expect(await screen.findByText("Option details saved.")).toBeInTheDocument();
  });

  it("shows an unsaved-changes notice while the header differs from the saved one", async () => {
    const user = userEvent.setup();
    await openEditor();
    expect(screen.queryByText("You have unsaved changes.")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Summary"), "Quiet beaches");
    expect(screen.getByText("You have unsaved changes.")).toBeInTheDocument();
  });
});

describe("itinerary editor: day plan", () => {
  it("sends the whole plan with PUT after a day is moved, added and removed", async () => {
    const user = userEvent.setup();
    await openEditor();
    await user.click(screen.getByRole("button", { name: "Move day 2 up" }));
    await user.click(screen.getByRole("button", { name: "Add day" }));
    expect(screen.getByLabelText("Day 3 title")).toHaveValue("Day 3");
    await user.click(screen.getByRole("button", { name: "Remove day 3" }));

    const seen = capture("put", DAYS_URL, () => HttpResponse.json(itineraryDetail()));
    await user.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => expect(seen.body).toBeDefined());
    expect(seen.body).toEqual({
      expectedVersion: 3,
      days: [
        {
          title: "Old Goa",
          items: [{ kind: "VEHICLE", vehicleId: VEHICLE_ID }],
        },
        {
          title: "Arrive in Panaji",
          description: "Check in and walk the beach.",
          overnightCity: "Goa",
          items: [{ kind: "HOTEL_STAY", hotelId: HOTEL_ID, nights: 2, rooms: 1, mealPlan: "CP" }],
        },
      ],
    });
    expect(await screen.findByText("Day plan saved.")).toBeInTheDocument();
  });

  it("adds an activity, moves it above the vehicle, and sends the items in order", async () => {
    const user = userEvent.setup();
    await openEditor();
    await user.click(screen.getAllByRole("button", { name: "Add activity" })[1] as HTMLElement);
    await user.type(screen.getByLabelText("Activity"), "Old Goa walk");
    await user.click(screen.getByRole("button", { name: "Move item 2 of day 2 up" }));
    const day2 = screen.getByRole("list", { name: "Items on day 2" });
    const first = within(day2).getAllByRole("listitem")[0] as HTMLElement;
    expect(within(first).getByDisplayValue("Old Goa walk")).toBeInTheDocument();

    const seen = capture("put", DAYS_URL, () => HttpResponse.json(itineraryDetail()));
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(seen.body).toBeDefined());
    const days = seen.body?.days as { items: unknown[] }[];
    expect(days[1]?.items).toEqual([
      { kind: "ACTIVITY", title: "Old Goa walk" },
      { kind: "VEHICLE", vehicleId: VEHICLE_ID },
    ]);
  });

  it("shows a loading state while the option loads", async () => {
    server.use(http.get(DETAIL_URL, () => new Promise(() => undefined)));
    renderApp(EDITOR);
    expect(await screen.findByRole("status", { name: "Loading itinerary" })).toBeInTheDocument();
  });

  it("adds a hotel stay chosen from the selection picker, with no management or supplier request", async () => {
    const user = userEvent.setup();
    server.use(
      ...catalogHandlers([
        http.get(SELECTION_HOTELS, () => HttpResponse.json(selectionPage([hotelSelection()]))),
      ]),
    );
    await openEditor();
    await user.click(screen.getAllByRole("button", { name: "Add hotel stay" })[0] as HTMLElement);
    const dialog = await screen.findByRole("dialog", { name: "Choose a hotel" });
    await user.click(await within(dialog).findByRole("button", { name: "Select Sea View Resort" }));
    expect(screen.queryByRole("dialog", { name: "Choose a hotel" })).not.toBeInTheDocument();
    const day1 = screen.getByRole("list", { name: "Items on day 1" });
    // The saved stay on day 1 and the newly added one share the same label.
    expect(within(day1).getAllByText("Sea View Resort, Goa")).toHaveLength(2);

    const seen = capture("put", DAYS_URL, () => HttpResponse.json(itineraryDetail()));
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(seen.body).toBeDefined());
    const days = seen.body?.days as { items: unknown[] }[];
    expect(days[0]?.items).toEqual([
      { kind: "HOTEL_STAY", hotelId: HOTEL_ID, nights: 2, rooms: 1, mealPlan: "CP" },
      { kind: "HOTEL_STAY", hotelId: HOTEL_ID, nights: 1, rooms: 1 },
    ]);

    const paths = recordedRequests.map((r) => new URL(r.url).pathname);
    // Management routes (/hotels, /transport/vehicles) and supplier lists are never read from the picker.
    expect(
      paths.filter(
        (p) =>
          p.startsWith("/api/v1/hotels") ||
          p.startsWith("/api/v1/transport") ||
          p.includes("supplier"),
      ),
    ).toEqual([]);
    expect(paths.some((p) => p.endsWith("/catalog/selection/hotels"))).toBe(true);
  });

  it("marks an item the server reports as unavailable", async () => {
    const days = itineraryDays();
    const unavailable = days[0]?.items[0];
    if (unavailable?.kind === "HOTEL_STAY") unavailable.hotel.available = false;
    server.use(http.get(DETAIL_URL, () => HttpResponse.json(itineraryDetail({ days }))));
    await openEditor();
    const day1 = screen.getByRole("list", { name: "Items on day 1" });
    expect(within(day1).getByText("No longer available")).toBeInTheDocument();
  });

  it("puts a catalog_item_not_available error on its item", async () => {
    const user = userEvent.setup();
    server.use(
      http.put(DAYS_URL, () =>
        problem(400, "VALIDATION_FAILED", {
          fieldErrors: [
            {
              path: "days.0.items.0.hotelId",
              code: "catalog_item_not_available",
              message: "Not available",
            },
          ],
        }),
      ),
    );
    await openEditor();
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    const day1 = screen.getByRole("list", { name: "Items on day 1" });
    expect(
      await within(day1).findByText(
        "This hotel or vehicle is no longer available. Remove it or pick another.",
      ),
    ).toBeInTheDocument();
  });

  it("keeps the user's edits after a 409 and discards them on Reload latest", async () => {
    const user = userEvent.setup();
    let version = 3;
    server.use(
      http.get(DETAIL_URL, () => {
        if (version === 3) return HttpResponse.json(itineraryDetail());
        const days = itineraryDays();
        const first = days[0];
        if (first) first.title = "Arrive in Panaji (updated)";
        return HttpResponse.json(itineraryDetail({ version: 4, days }));
      }),
      http.put(DAYS_URL, () => problem(409, "VERSION_CONFLICT")),
    );
    await openEditor();
    const dayTitle = screen.getByLabelText("Day 1 title");
    await user.clear(dayTitle);
    await user.type(dayTitle, "My local edit");
    await user.click(screen.getByRole("button", { name: "Save draft" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Someone else saved changes to this option while you were editing.",
    );
    expect(screen.getByLabelText("Day 1 title")).toHaveValue("My local edit");

    version = 4;
    await user.click(screen.getByRole("button", { name: "Reload latest (discard my edits)" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Day 1 title")).toHaveValue("Arrive in Panaji (updated)"),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("itinerary editor: access and lifecycle", () => {
  it("is read-only without the edit action", async () => {
    server.use(
      http.get(DETAIL_URL, () =>
        HttpResponse.json(itineraryDetail({ allowedActions: ["duplicate"] })),
      ),
    );
    await openEditor();
    expect(screen.getByLabelText("Option title")).toBeDisabled();
    expect(screen.getByLabelText("Day 1 title")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save option details" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save draft" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add day" })).not.toBeInTheDocument();
    expect(screen.getByText("You can view this option but not change it.")).toBeInTheDocument();
  });

  it("shows the forbidden state when the server refuses the option", async () => {
    server.use(http.get(DETAIL_URL, () => problem(403, "FORBIDDEN")));
    renderApp(EDITOR);
    expect(await screen.findByText(FORBIDDEN_MESSAGE)).toBeInTheDocument();
  });

  it("is read-only and offers restore once archived", async () => {
    server.use(
      http.get(DETAIL_URL, () =>
        HttpResponse.json(itineraryDetail({ archived: true, allowedActions: ["restore"] })),
      ),
    );
    await openEditor();
    expect(
      screen.getByText("This option is archived. Restore it to make changes."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Option title")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Restore option" })).toBeInTheDocument();
  });

  it("archives with a reason and the current version", async () => {
    const user = userEvent.setup();
    await openEditor();
    const seen = capture("post", `${DETAIL_URL}/archive`, () =>
      HttpResponse.json(itineraryDetail({ archived: true, version: 4 })),
    );
    await user.click(screen.getByRole("button", { name: "Archive option" }));
    const dialog = await screen.findByRole("dialog", { name: "Archive this option?" });
    await user.type(within(dialog).getByLabelText("Reason"), "Client cancelled the trip");
    await user.click(within(dialog).getByRole("button", { name: "Archive option" }));
    await waitFor(() => expect(seen.body).toBeDefined());
    expect(seen.body).toEqual({ expectedVersion: 3, reason: "Client cancelled the trip" });
  });
});
