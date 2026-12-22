import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { ITINERARY_ONE } from "@/test/itinerary-fixtures";
import { itineraryDefaultHandlers } from "@/test/msw/itinerary-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { templateDefaultHandlers, TEMPLATES_URL } from "@/test/msw/template-handlers";
import { renderApp } from "@/test/render-app";
import { templateDetail, TEMPLATE_ONE } from "@/test/template-fixtures";
import { HttpResponse, http } from "msw";
import { itineraryEditorPath, TEMPLATES_PATH } from "../paths";
import { capture, serveUserWith } from "./template-test-helpers";

registerMswLifecycle();

beforeEach(() => {
  server.use(...itineraryDefaultHandlers(), ...templateDefaultHandlers());
});

const EDITOR = itineraryEditorPath(ITINERARY_ONE);
const HEADING = "Option A – Goa weekend";

async function openEditor() {
  renderApp(EDITOR);
  return screen.findByRole("heading", { level: 1, name: HEADING });
}

async function openSaveDialog() {
  const user = userEvent.setup();
  await openEditor();
  await user.click(screen.getByRole("button", { name: "Save as template" }));
  return { user, dialog: await screen.findByRole("dialog", { name: "Save as template" }) };
}

describe("save as template: visibility", () => {
  it("is offered on an option to a user with itineraries.create", async () => {
    await openEditor();
    expect(screen.getByRole("button", { name: "Save as template" })).toBeInTheDocument();
  });

  it("is not offered without itineraries.create", async () => {
    serveUserWith(["itineraries.view", "itineraries.edit"]);
    await openEditor();
    expect(screen.queryByRole("button", { name: "Save as template" })).not.toBeInTheDocument();
  });
});

describe("save as template: payload and notice", () => {
  it("posts the name, description, tags and source option, then shows the notice and a link", async () => {
    const seen = capture("post", TEMPLATES_URL, () =>
      HttpResponse.json(templateDetail({ id: TEMPLATE_ONE, name: "Goa classic" }), { status: 201 }),
    );
    const { user, dialog } = await openSaveDialog();

    await user.type(within(dialog).getByLabelText("Template name"), "Goa classic");
    await user.type(within(dialog).getByLabelText("Description"), "Beach stay");
    await user.type(within(dialog).getByLabelText("Tags (comma separated)"), "beach, family");
    await user.click(within(dialog).getByRole("button", { name: "Save template" }));

    await waitFor(() => expect(seen.body).toBeDefined());
    expect(seen.body).toEqual({
      name: "Goa classic",
      description: "Beach stay",
      tags: ["beach", "family"],
      sourceItineraryId: ITINERARY_ONE,
    });
    const status = await within(dialog).findByRole("status");
    expect(status).toHaveTextContent("Saved as a template.");
    expect(within(status).getByRole("link", { name: "Open the template" })).toHaveAttribute(
      "href",
      `${TEMPLATES_PATH}/${TEMPLATE_ONE}`,
    );
  });

  it("leaves out the description and sends no tags as an empty list", async () => {
    const seen = capture("post", TEMPLATES_URL, () =>
      HttpResponse.json(templateDetail(), { status: 201 }),
    );
    const { user, dialog } = await openSaveDialog();

    await user.type(within(dialog).getByLabelText("Template name"), "Goa classic");
    await user.click(within(dialog).getByRole("button", { name: "Save template" }));

    await waitFor(() => expect(seen.body).toBeDefined());
    expect(seen.body).toEqual({ name: "Goa classic", tags: [], sourceItineraryId: ITINERARY_ONE });
  });

  it("sends nothing when the name is missing", async () => {
    const seen = capture("post", TEMPLATES_URL, () =>
      HttpResponse.json(templateDetail(), { status: 201 }),
    );
    const { user, dialog } = await openSaveDialog();

    await user.click(within(dialog).getByRole("button", { name: "Save template" }));

    expect(await within(dialog).findByText(/Too small/)).toBeInTheDocument();
    expect(seen.body).toBeUndefined();
  });
});

describe("save as template: errors", () => {
  it("maps a duplicate name to friendly copy", async () => {
    server.use(
      http.post(TEMPLATES_URL, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "duplicate_name", message: "Server text" }],
        }),
      ),
    );
    const { user, dialog } = await openSaveDialog();
    await user.type(within(dialog).getByLabelText("Template name"), "Goa long weekend");
    await user.click(within(dialog).getByRole("button", { name: "Save template" }));

    expect(
      await within(dialog).findByText(
        "A template with this name already exists. Choose another name.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Server text")).not.toBeInTheDocument();
  });

  it("maps contains_unavailable_items to the save copy", async () => {
    server.use(
      http.post(TEMPLATES_URL, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "contains_unavailable_items", message: "Server text" }],
        }),
      ),
    );
    const { user, dialog } = await openSaveDialog();
    await user.type(within(dialog).getByLabelText("Template name"), "Goa classic");
    await user.click(within(dialog).getByRole("button", { name: "Save template" }));

    expect(
      await within(dialog).findByText(
        "This plan uses a hotel or vehicle that is no longer available. Remove it or pick another.",
      ),
    ).toBeInTheDocument();
  });
});
