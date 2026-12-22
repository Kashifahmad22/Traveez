import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { serveUserWith } from "@/features/enquiries/enquiry-test-helpers";
import { DESTINATION_IDS, destinationFixture } from "@/test/destination-fixtures";
import { API } from "@/test/msw/customer-handlers";
import { ruleProblem } from "@/test/msw/destination-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import {
  DESTINATION_RELOAD_MESSAGE,
  DESTINATION_RULE_MESSAGES,
} from "@/features/destinations/messages";

registerMswLifecycle();

const PAGE = "/settings/destinations";
const LIST_API = `${API}/destinations`;
const NEW_ID = "01970000-0000-7000-8000-0000000000c1";

async function openPage() {
  renderApp(PAGE);
  return screen.findByRole("heading", { level: 1, name: "Destinations" });
}

/** Names of the rows with an Edit button, in the order shown. */
async function editableNames() {
  await screen.findByRole("list", { name: "Destinations" });
  return screen
    .queryAllByRole("button", { name: /^Edit / })
    .map((button) => button.getAttribute("aria-label")?.replace("Edit ", ""));
}

/** Captures the body of the next POST to the path and answers with `response`. */
function capture(method: "post" | "patch", path: string, response: () => Response) {
  const seen: { body: Record<string, unknown> | undefined } = { body: undefined };
  const handler = async ({ request }: { request: Request }) => {
    seen.body = (await request.json()) as Record<string, unknown>;
    return response();
  };
  server.use(method === "post" ? http.post(path, handler) : http.patch(path, handler));
  return seen;
}

describe("Settings > Destinations: list", () => {
  it("shows the heading, the search box and rows ordered by path, without archived places", async () => {
    await openPage();
    expect(await editableNames()).toEqual([
      "Calangute",
      "France",
      "Goa",
      "India",
      "Jaipur",
      "Paris",
    ]);
    expect(screen.getByRole("searchbox", { name: "Search destinations" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Restore Old Goa" })).toBeNull();
  });

  it("searches by name and other names after a short pause", async () => {
    const user = userEvent.setup();
    await openPage();
    await editableNames();
    await user.type(screen.getByRole("searchbox", { name: "Search destinations" }), "pink");
    await waitFor(async () => expect(await editableNames()).toEqual(["Jaipur"]));
  });

  it("filters by type", async () => {
    const user = userEvent.setup();
    await openPage();
    await editableNames();
    await user.selectOptions(screen.getByRole("combobox", { name: "Type" }), "CITY");
    await waitFor(async () => expect(await editableNames()).toEqual(["Jaipur", "Paris"]));
  });

  it("shows archived places only when Show archived is ticked, with Restore and no Edit", async () => {
    const user = userEvent.setup();
    await openPage();
    await editableNames();
    await user.click(screen.getByRole("checkbox", { name: "Show archived" }));
    expect(await screen.findByRole("button", { name: "Restore Old Goa" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit Old Goa" })).toBeNull();
    expect(screen.getByText("Archived")).toBeInTheDocument();
  });

  it("shows the empty state when nothing matches", async () => {
    server.use(
      http.get(LIST_API, () => HttpResponse.json({ items: [], page: 1, pageSize: 25, total: 0 })),
    );
    await openPage();
    expect(
      await screen.findByText(
        "No destinations yet. Add the countries, states, cities and areas you sell.",
      ),
    ).toBeInTheDocument();
  });

  it("shows the error state with a retry when the list cannot be loaded", async () => {
    server.use(http.get(LIST_API, () => problem(500, "INTERNAL_ERROR")));
    await openPage();
    // The query retries before it gives up, so the error state comes a little later.
    expect(await screen.findByRole("alert", {}, { timeout: 8000 })).toHaveTextContent(
      "Something went wrong.",
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("hides every write when the user cannot edit settings", async () => {
    serveUserWith(["settings.view"]);
    await openPage();
    await editableNames();
    expect(screen.queryByRole("button", { name: "Add destination" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit Jaipur" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Archive Jaipur" })).toBeNull();
  });
});

describe("Settings > Destinations: add", () => {
  it("adds a country with its code, and shows no Located in field for it", async () => {
    const user = userEvent.setup();
    const created = capture("post", LIST_API, () =>
      HttpResponse.json(
        destinationFixture({
          id: NEW_ID,
          name: "Spain",
          type: "COUNTRY",
          countryCode: "ES",
          isDomestic: false,
          path: "Spain",
        }),
        { status: 201 },
      ),
    );
    await openPage();
    await user.click(await screen.findByRole("button", { name: "Add destination" }));
    const dialog = await screen.findByRole("dialog", { name: "Add destination" });
    await user.selectOptions(within(dialog).getByLabelText("Type"), "COUNTRY");
    expect(within(dialog).queryByLabelText("Located in")).toBeNull();
    await user.type(within(dialog).getByLabelText("Name"), "Spain");
    await user.type(within(dialog).getByLabelText("Country code"), "es");
    await user.type(
      within(dialog).getByLabelText("Other names (comma separated)"),
      "Espana, Espagne",
    );
    await user.click(within(dialog).getByRole("button", { name: "Save destination" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Destination added.");
    expect(created.body).toEqual({
      type: "COUNTRY",
      name: "Spain",
      countryCode: "ES",
      aliases: ["Espana", "Espagne"],
    });
  });

  it("adds a city under a state: the country code is hidden and a parent is required", async () => {
    const user = userEvent.setup();
    const created = capture("post", LIST_API, () =>
      HttpResponse.json(
        destinationFixture({
          id: NEW_ID,
          name: "Panaji",
          type: "CITY",
          path: "Panaji, Goa, India",
          parent: { id: DESTINATION_IDS.goa, name: "Goa", type: "STATE" },
        }),
        { status: 201 },
      ),
    );
    await openPage();
    await user.click(await screen.findByRole("button", { name: "Add destination" }));
    const dialog = await screen.findByRole("dialog", { name: "Add destination" });
    expect(within(dialog).queryByLabelText("Country code")).toBeNull();
    await user.type(within(dialog).getByLabelText("Name"), "Panaji");
    await user.click(within(dialog).getByRole("button", { name: "Save destination" }));
    expect(await within(dialog).findByText("Choose where this place is")).toBeInTheDocument();
    expect(created.body).toBeUndefined();

    await user.type(within(dialog).getByLabelText("Located in"), "Goa");
    const option = await within(dialog).findByRole("option", { name: /Goa, India/ });
    await user.click(option);
    expect(within(dialog).getByText("Selected: Goa, India")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Save destination" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Destination added.");
    expect(created.body).toEqual({
      type: "CITY",
      name: "Panaji",
      parentId: DESTINATION_IDS.goa,
      aliases: [],
    });
  });

  it("offers only places ranked higher than the type being added", async () => {
    const user = userEvent.setup();
    await openPage();
    await user.click(await screen.findByRole("button", { name: "Add destination" }));
    const dialog = await screen.findByRole("dialog", { name: "Add destination" });
    // A city cannot sit under an area: Calangute is an area.
    await user.type(within(dialog).getByLabelText("Located in"), "Calangute");
    expect(
      await within(dialog).findByText(/No active place of a higher level matches/),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole("option", { name: /Calangute/ })).toBeNull();
  });

  it("shows the copy for a business-rule refusal inside the dialog", async () => {
    const user = userEvent.setup();
    server.use(http.post(LIST_API, () => ruleProblem("duplicate_name")));
    await openPage();
    await user.click(await screen.findByRole("button", { name: "Add destination" }));
    const dialog = await screen.findByRole("dialog", { name: "Add destination" });
    await user.selectOptions(within(dialog).getByLabelText("Type"), "COUNTRY");
    await user.type(within(dialog).getByLabelText("Name"), "India");
    await user.type(within(dialog).getByLabelText("Country code"), "IN");
    await user.click(within(dialog).getByRole("button", { name: "Save destination" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      DESTINATION_RULE_MESSAGES.duplicate_name,
    );
  });
});

describe("Settings > Destinations: edit", () => {
  it("changes other names with expectedVersion and shows the saved notice", async () => {
    const user = userEvent.setup();
    const patched = capture("patch", `${LIST_API}/${DESTINATION_IDS.jaipur}`, () =>
      HttpResponse.json(
        destinationFixture({
          id: DESTINATION_IDS.jaipur,
          name: "Jaipur",
          type: "CITY",
          path: "Jaipur, India",
          aliases: ["Pink City", "JP"],
          version: 2,
        }),
      ),
    );
    await openPage();
    await editableNames();
    await user.click(screen.getByRole("button", { name: "Edit Jaipur" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit destination" });
    const aliases = within(dialog).getByLabelText("Other names (comma separated)");
    expect(aliases).toHaveValue("Pink City");
    await user.clear(aliases);
    await user.type(aliases, "Pink City, JP");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Destination updated.");
    expect(patched.body).toEqual({ expectedVersion: 1, aliases: ["Pink City", "JP"] });
  });

  it("asks for a reload on a stale record", async () => {
    const user = userEvent.setup();
    server.use(
      http.patch(`${LIST_API}/${DESTINATION_IDS.jaipur}`, () => problem(409, "VERSION_CONFLICT")),
    );
    await openPage();
    await editableNames();
    await user.click(screen.getByRole("button", { name: "Edit Jaipur" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit destination" });
    await user.type(within(dialog).getByLabelText("Other names (comma separated)"), ", JP");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(DESTINATION_RELOAD_MESSAGE);
  });
});

describe("Settings > Destinations: archive and restore", () => {
  it("archives with a reason and shows the notice", async () => {
    const user = userEvent.setup();
    const archived = capture("post", `${LIST_API}/${DESTINATION_IDS.jaipur}/archive`, () =>
      HttpResponse.json(
        destinationFixture({
          id: DESTINATION_IDS.jaipur,
          name: "Jaipur",
          type: "CITY",
          path: "Jaipur, India",
          archived: true,
          version: 2,
        }),
      ),
    );
    await openPage();
    await editableNames();
    await user.click(screen.getByRole("button", { name: "Archive Jaipur" }));
    const dialog = await screen.findByRole("dialog", { name: "Archive Jaipur" });
    await user.type(within(dialog).getByLabelText("Reason"), "Stopped selling this route");
    await user.click(within(dialog).getByRole("button", { name: "Archive destination" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Destination archived.");
    expect(archived.body).toEqual({ expectedVersion: 1, reason: "Stopped selling this route" });
  });

  it("explains an already-archived refusal from the server", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(`${LIST_API}/${DESTINATION_IDS.jaipur}/archive`, () =>
        ruleProblem("already_archived"),
      ),
    );
    await openPage();
    await editableNames();
    await user.click(screen.getByRole("button", { name: "Archive Jaipur" }));
    const dialog = await screen.findByRole("dialog", { name: "Archive Jaipur" });
    await user.type(within(dialog).getByLabelText("Reason"), "Stopped selling this route");
    await user.click(within(dialog).getByRole("button", { name: "Archive destination" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      DESTINATION_RULE_MESSAGES.already_archived,
    );
  });

  it("restores an archived place with a reason", async () => {
    const user = userEvent.setup();
    const restored = capture("post", `${LIST_API}/${DESTINATION_IDS.oldGoa}/restore`, () =>
      HttpResponse.json(
        destinationFixture({
          id: DESTINATION_IDS.oldGoa,
          name: "Old Goa",
          type: "CITY",
          path: "Old Goa, India",
          version: 3,
        }),
      ),
    );
    await openPage();
    await editableNames();
    await user.click(screen.getByRole("checkbox", { name: "Show archived" }));
    await user.click(await screen.findByRole("button", { name: "Restore Old Goa" }));
    const dialog = await screen.findByRole("dialog", { name: "Restore Old Goa" });
    await user.type(within(dialog).getByLabelText("Reason"), "Selling again next season");
    await user.click(within(dialog).getByRole("button", { name: "Restore destination" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Destination restored.");
    expect(restored.body).toEqual({ expectedVersion: 2, reason: "Selling again next season" });
  });
});
