import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ItineraryTemplateDetail } from "@ghar/contracts";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import { HOTEL_ID, VEHICLE_ID } from "@/test/catalog-fixtures";
import { templateDetail, TEMPLATE_ONE } from "@/test/template-fixtures";
import { problem } from "@/test/msw/problems";
import { recordedRequests } from "@/test/msw/handlers";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { templateDefaultHandlers } from "@/test/msw/template-handlers";
import { renderApp } from "@/test/render-app";
import { ITINERARY_UNAVAILABLE_ITEM_MESSAGE } from "../messages";
import { TEMPLATES_PATH } from "../paths";
import { capture, templateDetailUrl } from "./template-test-helpers";
import { TEMPLATE_VERSION_CONFLICT_MESSAGE, TEMPLATE_FORBIDDEN_MESSAGE } from "./messages";

registerMswLifecycle();

beforeEach(() => {
  server.use(...templateDefaultHandlers());
});

const DETAIL = `${TEMPLATES_PATH}/${TEMPLATE_ONE}`;
const DETAIL_URL = templateDetailUrl(TEMPLATE_ONE);
const HEADING = "Goa long weekend";
const CONFLICT_TEXT = "Someone else saved changes to this template while you were editing.";

/** Serves the detail the page loads first. Later GETs (after a reload) get the same record. */
function serveDetail(overrides: Partial<ItineraryTemplateDetail> = {}) {
  server.use(http.get(DETAIL_URL, () => HttpResponse.json(templateDetail(overrides))));
}

async function openDetail(overrides: Partial<ItineraryTemplateDetail> = {}) {
  serveDetail(overrides);
  renderApp(DETAIL);
  return screen.findByRole("heading", { level: 1, name: HEADING });
}

const ACTION_NAMES = ["Edit details", "Edit days", "Archive template", "Restore template"];

describe("template detail: content", () => {
  it("shows the header fields, the lists and a read-only day plan", async () => {
    await openDetail();
    expect(screen.getByText("Beach stay with a Old Goa day trip.")).toBeInTheDocument();
    expect(screen.getByText("beach")).toBeInTheDocument();
    expect(screen.getByText("family")).toBeInTheDocument();
    expect(screen.getByText("Created by")).toBeInTheDocument();
    expect(screen.getByText("Breakfast")).toBeInTheDocument();
    expect(screen.getByText("None listed.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Day plan" })).toBeInTheDocument();
    expect(screen.getByDisplayValue("Arrive in Panaji")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Old Goa")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save days" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add day" })).not.toBeInTheDocument();
  });

  it("shows no action buttons when allowedActions is empty", async () => {
    await openDetail({ allowedActions: [] });
    for (const name of ACTION_NAMES) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(screen.getByText("You can view this template but not change it.")).toBeInTheDocument();
  });

  it("shows only edit actions when allowedActions is edit", async () => {
    await openDetail({ allowedActions: ["edit"] });
    expect(screen.getByRole("button", { name: "Edit details" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit days" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Archive template" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Restore template" })).not.toBeInTheDocument();
  });

  it("shows every action when allowedActions lists all three", async () => {
    await openDetail({ allowedActions: ["edit", "archive", "restore"] });
    for (const name of ACTION_NAMES) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
  });

  it("shows the archived state and only restore when archived", async () => {
    await openDetail({ archived: true, allowedActions: ["restore"] });
    expect(screen.getByText("Archived")).toBeInTheDocument();
    expect(
      screen.getByText("This template is archived. Restore it to make changes."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restore template" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit details" })).not.toBeInTheDocument();
  });

  it("shows the not-found state for a malformed id", async () => {
    renderApp(`${TEMPLATES_PATH}/not-a-uuid`);
    expect(await screen.findByText(/not found/i)).toBeInTheDocument();
  });
});

describe("template detail: edit details", () => {
  it("sends only the changed fields with the loaded version", async () => {
    const user = userEvent.setup();
    await openDetail({ allowedActions: ["edit"] });
    const seen = capture("patch", DETAIL_URL, () =>
      HttpResponse.json(
        templateDetail({ name: "Goa classic", tags: ["beach", "family", "couple"], version: 3 }),
      ),
    );

    await user.click(screen.getByRole("button", { name: "Edit details" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit details" });
    const name = within(dialog).getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "Goa classic");
    const tags = within(dialog).getByLabelText("Tags (comma separated)");
    await user.clear(tags);
    await user.type(tags, "beach, family, couple");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(seen.body).toBeDefined());
    expect(seen.body).toEqual({
      expectedVersion: 2,
      name: "Goa classic",
      tags: ["beach", "family", "couple"],
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Template updated.");
    expect(screen.queryByRole("dialog", { name: "Edit details" })).not.toBeInTheDocument();
  });

  it("closes without a request when nothing changed", async () => {
    const user = userEvent.setup();
    await openDetail({ allowedActions: ["edit"] });
    await user.click(screen.getByRole("button", { name: "Edit details" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit details" });
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Edit details" })).not.toBeInTheDocument(),
    );
    expect(recordedRequests.filter((r) => r.method === "PATCH")).toHaveLength(0);
  });

  it("shows the reload prompt on a 409 and closes the dialog", async () => {
    const user = userEvent.setup();
    await openDetail({ allowedActions: ["edit"] });
    server.use(http.patch(DETAIL_URL, () => problem(409, "VERSION_CONFLICT")));

    await user.click(screen.getByRole("button", { name: "Edit details" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit details" });
    await user.type(within(dialog).getByLabelText("Summary"), " Quiet beaches");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(CONFLICT_TEXT);
    expect(
      screen.getByRole("button", { name: "Reload latest (discard my edits)" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Edit details" })).not.toBeInTheDocument();
  });

  it("maps a duplicate name to friendly copy and never shows server text", async () => {
    const user = userEvent.setup();
    await openDetail({ allowedActions: ["edit"] });
    server.use(
      http.patch(DETAIL_URL, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [
            { path: "", code: "duplicate_name", message: "Server text that must not show" },
          ],
        }),
      ),
    );

    await user.click(screen.getByRole("button", { name: "Edit details" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit details" });
    await user.type(within(dialog).getByLabelText("Summary"), " Quiet beaches");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    expect(
      await within(dialog).findByText(
        "A template with this name already exists. Choose another name.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Server text that must not show")).not.toBeInTheDocument();
  });

  it("maps 403 to the creator-or-manager copy", async () => {
    const user = userEvent.setup();
    await openDetail({ allowedActions: ["edit"] });
    server.use(
      http.patch(DETAIL_URL, () =>
        problem(403, "FORBIDDEN", { requiredPermission: "itineraries.edit" }),
      ),
    );

    await user.click(screen.getByRole("button", { name: "Edit details" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit details" });
    await user.type(within(dialog).getByLabelText("Summary"), " Quiet beaches");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    expect(await within(dialog).findByText(TEMPLATE_FORBIDDEN_MESSAGE)).toBeInTheDocument();
    expect(TEMPLATE_FORBIDDEN_MESSAGE).toBe(
      "Only its creator or a manager can change this template.",
    );
  });

  it("does not send a request when a number is not whole", async () => {
    const user = userEvent.setup();
    await openDetail({ allowedActions: ["edit"] });
    const seen = capture("patch", DETAIL_URL, () => HttpResponse.json(templateDetail()));

    await user.click(screen.getByRole("button", { name: "Edit details" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit details" });
    await user.clear(within(dialog).getByLabelText("Nights"));
    await user.type(within(dialog).getByLabelText("Nights"), "four");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    expect(await within(dialog).findByText("Enter a whole number.")).toBeInTheDocument();
    expect(seen.body).toBeUndefined();
  });
});

describe("template detail: edit days", () => {
  it("sends the whole plan with the loaded version and an added day", async () => {
    const user = userEvent.setup();
    await openDetail({ allowedActions: ["edit"] });
    const seen = capture("put", `${DETAIL_URL}/days`, () =>
      HttpResponse.json(templateDetail({ version: 3 })),
    );

    await user.click(screen.getByRole("button", { name: "Edit days" }));
    await user.click(screen.getByRole("button", { name: "Add day" }));
    await user.click(screen.getByRole("button", { name: "Save days" }));

    await waitFor(() => expect(seen.body).toBeDefined());
    expect(seen.body).toEqual({
      expectedVersion: 2,
      days: [
        {
          title: "Arrive in Panaji",
          description: "Check in and walk the beach.",
          overnightCity: "Goa",
          items: [{ kind: "HOTEL_STAY", hotelId: HOTEL_ID, nights: 2, rooms: 1, mealPlan: "CP" }],
        },
        {
          title: "Old Goa",
          items: [{ kind: "VEHICLE", vehicleId: VEHICLE_ID }],
        },
        { title: "Day 3", items: [] },
      ],
    });
    expect(await screen.findByText("Days saved.")).toBeInTheDocument();
  });

  it("shows the item message at its position for a hotel or vehicle that is no longer available", async () => {
    const user = userEvent.setup();
    await openDetail({ allowedActions: ["edit"] });
    server.use(
      http.put(`${DETAIL_URL}/days`, () =>
        problem(400, "VALIDATION_FAILED", {
          fieldErrors: [
            { path: "days.1.items.0.vehicleId", code: "catalog_item_not_available", message: "x" },
          ],
        }),
      ),
    );

    await user.click(screen.getByRole("button", { name: "Edit days" }));
    await user.click(screen.getByRole("button", { name: "Save days" }));

    expect(await screen.findByText(ITINERARY_UNAVAILABLE_ITEM_MESSAGE)).toBeInTheDocument();
  });

  it("keeps the edits and offers reload on a 409", async () => {
    const user = userEvent.setup();
    await openDetail({ allowedActions: ["edit"] });
    server.use(http.put(`${DETAIL_URL}/days`, () => problem(409, "VERSION_CONFLICT")));

    await user.click(screen.getByRole("button", { name: "Edit days" }));
    await user.click(screen.getByRole("button", { name: "Add day" }));
    await user.click(screen.getByRole("button", { name: "Save days" }));

    expect(await screen.findByText(CONFLICT_TEXT)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Reload latest (discard my edits)" }),
    ).toBeInTheDocument();
    expect(screen.getByDisplayValue("Day 3")).toBeInTheDocument();
  });

  it("shows the business-rule copy for a plan the server refuses", async () => {
    const user = userEvent.setup();
    await openDetail({ allowedActions: ["edit"] });
    server.use(
      http.put(`${DETAIL_URL}/days`, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "record_archived", message: "Server text" }],
        }),
      ),
    );

    await user.click(screen.getByRole("button", { name: "Edit days" }));
    await user.click(screen.getByRole("button", { name: "Save days" }));

    expect(
      await screen.findByText("This template is archived. Restore it before making changes."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Server text")).not.toBeInTheDocument();
  });
});

describe("template detail: archive and restore", () => {
  it("archives with a reason and the loaded version", async () => {
    const user = userEvent.setup();
    await openDetail({ allowedActions: ["edit", "archive"] });
    const seen = capture("post", `${DETAIL_URL}/archive`, () =>
      HttpResponse.json(
        templateDetail({ archived: true, version: 3, allowedActions: ["restore"] }),
      ),
    );

    await user.click(screen.getByRole("button", { name: "Archive template" }));
    const dialog = await screen.findByRole("dialog", { name: "Archive this template?" });
    await user.type(within(dialog).getByLabelText(/reason/i), "Replaced by a newer plan");
    await user.click(within(dialog).getByRole("button", { name: "Archive template" }));

    await waitFor(() => expect(seen.body).toBeDefined());
    expect(seen.body).toEqual({ expectedVersion: 2, reason: "Replaced by a newer plan" });
    expect(await screen.findByRole("status")).toHaveTextContent("Template archived.");
  });

  it("does not archive without a reason of at least five characters", async () => {
    const user = userEvent.setup();
    await openDetail({ allowedActions: ["edit", "archive"] });
    const seen = capture("post", `${DETAIL_URL}/archive`, () =>
      HttpResponse.json(templateDetail()),
    );

    await user.click(screen.getByRole("button", { name: "Archive template" }));
    const dialog = await screen.findByRole("dialog", { name: "Archive this template?" });
    await user.type(within(dialog).getByLabelText(/reason/i), "no");
    await user.click(within(dialog).getByRole("button", { name: "Archive template" }));

    expect(await within(dialog).findByText(/Too small/)).toBeInTheDocument();
    expect(seen.body).toBeUndefined();
  });

  it("shows the already-archived copy from the server", async () => {
    const user = userEvent.setup();
    await openDetail({ allowedActions: ["archive"] });
    server.use(
      http.post(`${DETAIL_URL}/archive`, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "already_archived", message: "Server text" }],
        }),
      ),
    );

    await user.click(screen.getByRole("button", { name: "Archive template" }));
    const dialog = await screen.findByRole("dialog", { name: "Archive this template?" });
    await user.type(within(dialog).getByLabelText(/reason/i), "Replaced by a newer plan");
    await user.click(within(dialog).getByRole("button", { name: "Archive template" }));

    expect(
      await within(dialog).findByText("This template is already archived."),
    ).toBeInTheDocument();
  });

  it("restores with a reason and reports it", async () => {
    const user = userEvent.setup();
    await openDetail({ archived: true, allowedActions: ["restore"] });
    const seen = capture("post", `${DETAIL_URL}/restore`, () =>
      HttpResponse.json(templateDetail({ version: 3, allowedActions: ["edit", "archive"] })),
    );

    await user.click(screen.getByRole("button", { name: "Restore template" }));
    const dialog = await screen.findByRole("dialog", { name: "Restore this template?" });
    await user.type(within(dialog).getByLabelText(/reason/i), "Needed again for Goa");
    await user.click(within(dialog).getByRole("button", { name: "Restore template" }));

    await waitFor(() => expect(seen.body).toBeDefined());
    expect(seen.body).toEqual({ expectedVersion: 2, reason: "Needed again for Goa" });
    expect(await screen.findByRole("status")).toHaveTextContent("Template restored.");
  });

  it("closes the dialog on a 409 and shows the reload prompt", async () => {
    const user = userEvent.setup();
    await openDetail({ archived: true, allowedActions: ["restore"] });
    server.use(http.post(`${DETAIL_URL}/restore`, () => problem(409, "VERSION_CONFLICT")));

    await user.click(screen.getByRole("button", { name: "Restore template" }));
    const dialog = await screen.findByRole("dialog", { name: "Restore this template?" });
    await user.type(within(dialog).getByLabelText(/reason/i), "Needed again for Goa");
    await user.click(within(dialog).getByRole("button", { name: "Restore template" }));

    expect(await screen.findByText(CONFLICT_TEXT)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(TEMPLATE_VERSION_CONFLICT_MESSAGE).toContain("changed by someone else");
  });
});
