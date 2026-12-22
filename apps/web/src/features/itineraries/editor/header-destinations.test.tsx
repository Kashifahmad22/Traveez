import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import { ITINERARY_ONE, itineraryDetail } from "@/test/itinerary-fixtures";
import { itineraryDefaultHandlers, ITINERARIES_URL } from "@/test/msw/itinerary-handlers";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { itineraryEditorPath } from "../paths";

registerMswLifecycle();

beforeEach(() => {
  server.use(...itineraryDefaultHandlers());
});

const EDITOR = itineraryEditorPath(ITINERARY_ONE);
const DETAIL_URL = `${ITINERARIES_URL}/${ITINERARY_ONE}`;

describe("itinerary editor: header destinations", () => {
  it("edits destinations as chips and saves them as a list of names", async () => {
    const user = userEvent.setup();
    renderApp(EDITOR);
    await screen.findByRole("heading", { level: 1, name: "Option A – Goa weekend" });
    const list = screen.getByRole("list", { name: "Destinations chosen" });
    expect(list).toHaveTextContent("Goa");

    await user.click(screen.getByRole("button", { name: "Remove Goa" }));
    const input = screen.getByRole("combobox", { name: "Destinations" });
    await user.type(input, "jai");
    await user.click(await screen.findByRole("option", { name: /Jaipur, India/ }));
    await user.type(input, "Pushkar{Enter}");

    let body: Record<string, unknown> | undefined;
    server.use(
      http.patch(DETAIL_URL, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          itineraryDetail({ destinations: ["Jaipur", "Pushkar"], version: 4 }),
        );
      }),
    );
    await user.click(screen.getByRole("button", { name: "Save option details" }));
    await waitFor(() => expect(body).toBeDefined());
    expect(body).toMatchObject({ destinations: ["Jaipur", "Pushkar"] });
    expect(await screen.findByText("Option details saved.")).toBeInTheDocument();
    expect(
      within(screen.getByRole("list", { name: "Destinations chosen" })).getAllByRole("listitem"),
    ).toHaveLength(2);
  });
});
