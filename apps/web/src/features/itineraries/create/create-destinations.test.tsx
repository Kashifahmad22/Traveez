import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { ENQUIRY_ONE } from "@/test/enquiry-fixtures";
import { ITINERARY_TWO, itineraryDetail } from "@/test/itinerary-fixtures";
import { ITINERARIES_URL } from "@/test/msw/itinerary-handlers";
import { registerMswLifecycle, server } from "@/test/msw/server";
import {
  openEnquiry,
  serveEnquiry,
  serveUserWith,
} from "@/features/enquiries/enquiry-test-helpers";

registerMswLifecycle();

async function openCreateDialog() {
  serveEnquiry([http.get(ITINERARIES_URL, () => HttpResponse.json({ items: [] }))], {});
  const user = userEvent.setup();
  await openEnquiry();
  await user.click(await screen.findByRole("button", { name: "New itinerary" }));
  const dialog = await screen.findByRole("dialog", { name: "New itinerary option" });
  return { user, dialog };
}

describe("new itinerary option: destinations", () => {
  it("starts with the enquiry's places as chips and adds a suggested place by keyboard", async () => {
    const { user, dialog } = await openCreateDialog();
    expect(within(dialog).getByRole("list", { name: "Destinations chosen" })).toHaveTextContent(
      "Goa",
    );

    const input = within(dialog).getByRole("combobox", { name: "Destinations" });
    await user.type(input, "jai");
    expect(
      await within(dialog).findByRole("option", { name: /Jaipur.*Jaipur, India/ }),
    ).toBeInTheDocument();
    await user.keyboard("{ArrowDown}{Enter}");
    expect(within(dialog).getByRole("list", { name: "Destinations chosen" })).toHaveTextContent(
      "Jaipur",
    );
  });

  it("sends the destinations as a list of names, with free text kept as typed", async () => {
    const { user, dialog } = await openCreateDialog();
    let body: Record<string, unknown> | undefined;
    server.use(
      http.post(ITINERARIES_URL, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          itineraryDetail({ id: ITINERARY_TWO, optionNo: 2, title: "Goa" }),
          {
            status: 201,
          },
        );
      }),
      http.get(`${ITINERARIES_URL}/${ITINERARY_TWO}`, () =>
        HttpResponse.json(
          itineraryDetail({ id: ITINERARY_TWO, optionNo: 2, title: "Goa", days: [] }),
        ),
      ),
    );
    const input = within(dialog).getByRole("combobox", { name: "Destinations" });
    await user.type(input, "Hampi{Enter}");
    await user.click(within(dialog).getByRole("button", { name: "Create option" }));
    await waitFor(() => expect(body).toBeDefined());
    expect(body).toMatchObject({ enquiryId: ENQUIRY_ONE, destinations: ["Goa", "Hampi"] });
  });

  it("shows no suggestions without enquiries.view, and free text still works", async () => {
    serveUserWith(["enquiries.view", "itineraries.view", "itineraries.create"]);
    const { user, dialog } = await openCreateDialog();
    const input = within(dialog).getByRole("combobox", { name: "Destinations" });
    await user.type(input, "Jaipur");
    expect(within(dialog).queryByRole("option", { name: /Jaipur, India/ })).toBeNull();
    await user.keyboard("{Enter}");
    expect(within(dialog).getByRole("list", { name: "Destinations chosen" })).toHaveTextContent(
      "Jaipur",
    );
  });
});
