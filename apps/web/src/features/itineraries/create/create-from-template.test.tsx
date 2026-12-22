import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import type { EnquiryDetail } from "@ghar/contracts";
import { ENQUIRY_ONE } from "@/test/enquiry-fixtures";
import { ITINERARY_TWO, itineraryDetail } from "@/test/itinerary-fixtures";
import { ITINERARIES_URL, itineraryDefaultHandlers } from "@/test/msw/itinerary-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { templateDefaultHandlers, TEMPLATES_URL } from "@/test/msw/template-handlers";
import { templateList, templateSummary, TEMPLATE_ONE } from "@/test/template-fixtures";
import {
  openEnquiry,
  serveEnquiry,
  serveUserWith,
} from "@/features/enquiries/enquiry-test-helpers";
import { capture } from "../templates/template-test-helpers";

registerMswLifecycle();

const TEMPLATE_NAME = "Goa and Gokarna";

beforeEach(() => {
  server.use(...itineraryDefaultHandlers(), ...templateDefaultHandlers());
});

/**
 * Serves the enquiry (prefill: Goa, 4 nights) and one active template: Goa and Gokarna, 5 nights, 3 days. The enquiry
 * has no travel dates, so the template's nights are not checked against dates. The user holds no quotations.view, so
 * the enquiry page does not ask for quotations.
 */
function serveTemplates(
  enquiry: Partial<EnquiryDetail> = { travelStart: null, travelEnd: null },
  templateNights = 5,
) {
  serveUserWith(["enquiries.view", "itineraries.view", "itineraries.create"]);
  serveEnquiry(
    [
      http.get(TEMPLATES_URL, () =>
        HttpResponse.json(
          templateList([
            templateSummary({
              id: TEMPLATE_ONE,
              name: TEMPLATE_NAME,
              destinations: ["Goa", "Gokarna"],
              nights: templateNights,
              dayCount: 3,
            }),
          ]),
        ),
      ),
      http.get(`${ITINERARIES_URL}/${ITINERARY_TWO}`, () =>
        HttpResponse.json(
          itineraryDetail({ id: ITINERARY_TWO, optionNo: 1, title: "Goa", days: [] }),
        ),
      ),
    ],
    enquiry,
  );
}

async function openDialog() {
  const user = userEvent.setup();
  await openEnquiry();
  await user.click(await screen.findByRole("button", { name: "New itinerary" }));
  return { user, dialog: await screen.findByRole("dialog", { name: "New itinerary option" }) };
}

async function chooseTemplate(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
  const input = within(dialog).getByRole("combobox", { name: "Start from template" });
  await user.type(input, "goa");
  await user.click(await screen.findByRole("option", { name: new RegExp(TEMPLATE_NAME) }));
}

describe("new option from a template: picker", () => {
  it("shows the chosen template's name and day count and prefills destinations and nights", async () => {
    serveTemplates();
    const { user, dialog } = await openDialog();

    await chooseTemplate(user, dialog);

    expect(within(dialog).getByText(/Starting from/)).toHaveTextContent(
      `Starting from ${TEMPLATE_NAME} · 3 days`,
    );
    expect(within(dialog).getByRole("list", { name: "Destinations chosen" })).toHaveTextContent(
      "Gokarna",
    );
    expect(within(dialog).getByLabelText("Nights")).toHaveValue("5");
  });

  it("keeps the nights the user already changed", async () => {
    serveTemplates();
    const { user, dialog } = await openDialog();
    await user.clear(within(dialog).getByLabelText("Nights"));
    await user.type(within(dialog).getByLabelText("Nights"), "3");

    await chooseTemplate(user, dialog);

    expect(within(dialog).getByLabelText("Nights")).toHaveValue("3");
    expect(within(dialog).getByRole("list", { name: "Destinations chosen" })).toHaveTextContent(
      "Gokarna",
    );
  });

  it("removes the chosen template without clearing the form", async () => {
    serveTemplates();
    const { user, dialog } = await openDialog();
    await chooseTemplate(user, dialog);

    await user.click(within(dialog).getByRole("button", { name: "Remove template" }));

    expect(within(dialog).queryByText(/Starting from/)).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText("Option title")).toHaveValue("Goa");
  });
});

describe("new option from a template: nights and travel dates", () => {
  it("(a) without travel dates, prefills nights and restores them on removal", async () => {
    serveTemplates();
    const { user, dialog } = await openDialog();
    expect(within(dialog).getByLabelText("Nights")).toHaveValue("4");

    await chooseTemplate(user, dialog);
    expect(within(dialog).getByLabelText("Nights")).toHaveValue("5");
    expect(within(dialog).queryByRole("note")).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Remove template" }));
    expect(within(dialog).getByLabelText("Nights")).toHaveValue("4");
    const destinations = within(dialog).getByRole("list", { name: "Destinations chosen" });
    expect(destinations).toHaveTextContent("Goa");
    expect(destinations).not.toHaveTextContent("Gokarna");
  });

  it("(a) keeps nights the user changed after choosing when the template is removed", async () => {
    serveTemplates();
    const { user, dialog } = await openDialog();
    await chooseTemplate(user, dialog);
    await user.clear(within(dialog).getByLabelText("Nights"));
    await user.type(within(dialog).getByLabelText("Nights"), "7");

    await user.click(within(dialog).getByRole("button", { name: "Remove template" }));
    expect(within(dialog).getByLabelText("Nights")).toHaveValue("7");
  });

  it("(b) with travel dates and different nights keeps nights, shows the note and sends matching nights", async () => {
    serveTemplates({}, 5);
    const seen = capture("post", ITINERARIES_URL, () =>
      HttpResponse.json(itineraryDetail({ id: ITINERARY_TWO, optionNo: 1, title: "Goa" }), {
        status: 201,
      }),
    );
    const { user, dialog } = await openDialog();
    const datesNights = within(dialog).getByLabelText("Nights").getAttribute("value") ?? "";
    await chooseTemplate(user, dialog);

    expect(within(dialog).getByLabelText("Nights")).toHaveValue(datesNights);
    expect(within(dialog).getByRole("note")).toHaveTextContent(
      "This template was planned for 5 nights; this option keeps the enquiry's dates.",
    );
    expect(within(dialog).getByRole("list", { name: "Destinations chosen" })).toHaveTextContent(
      "Gokarna",
    );

    await user.click(within(dialog).getByRole("button", { name: "Create option" }));
    await waitFor(() => expect(seen.body).toBeDefined());
    expect(seen.body).toMatchObject({
      templateId: TEMPLATE_ONE,
      nights: Number(datesNights),
      destinations: ["Goa", "Gokarna"],
    });
    expect(seen.body).toHaveProperty("travelStart");
  });

  it("(c) with travel dates and equal nights shows no note", async () => {
    serveTemplates({}, 4);
    const { user, dialog } = await openDialog();
    await chooseTemplate(user, dialog);

    expect(within(dialog).queryByRole("note")).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText("Nights")).toHaveValue("4");
  });
});

describe("new option from a template: create", () => {
  it("sends templateId with the prefilled trip and opens the new option", async () => {
    serveTemplates();
    const seen = capture("post", ITINERARIES_URL, () =>
      HttpResponse.json(itineraryDetail({ id: ITINERARY_TWO, optionNo: 1, title: "Goa" }), {
        status: 201,
      }),
    );
    const { user, dialog } = await openDialog();
    await chooseTemplate(user, dialog);

    await user.click(within(dialog).getByRole("button", { name: "Create option" }));

    await waitFor(() => expect(seen.body).toBeDefined());
    expect(seen.body).toMatchObject({
      enquiryId: ENQUIRY_ONE,
      templateId: TEMPLATE_ONE,
      destinations: ["Goa", "Gokarna"],
      nights: 5,
    });
  });

  it("sends no templateId when no template is chosen", async () => {
    serveTemplates();
    const seen = capture("post", ITINERARIES_URL, () =>
      HttpResponse.json(itineraryDetail({ id: ITINERARY_TWO }), { status: 201 }),
    );
    const { user, dialog } = await openDialog();

    await user.click(within(dialog).getByRole("button", { name: "Create option" }));

    await waitFor(() => expect(seen.body).toBeDefined());
    expect(seen.body).not.toHaveProperty("templateId");
  });

  it("maps template_not_available to friendly copy", async () => {
    serveTemplates();
    server.use(
      http.post(ITINERARIES_URL, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [
            { path: "templateId", code: "template_not_available", message: "Server text" },
          ],
        }),
      ),
    );
    const { user, dialog } = await openDialog();
    await chooseTemplate(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "Create option" }));

    expect(
      await within(dialog).findByText(
        "This template is no longer available. Choose another template.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Server text")).not.toBeInTheDocument();
  });

  it("maps contains_unavailable_items to friendly copy", async () => {
    serveTemplates();
    server.use(
      http.post(ITINERARIES_URL, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "contains_unavailable_items", message: "Server text" }],
        }),
      ),
    );
    const { user, dialog } = await openDialog();
    await chooseTemplate(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "Create option" }));

    expect(
      await within(dialog).findByText(
        "This template uses a hotel or vehicle that is no longer available, so this option cannot start from it. Choose another template or ask a manager to update it.",
      ),
    ).toBeInTheDocument();
  });
});

describe("new option from a template: permissions", () => {
  it("shows no template UI to a user without itineraries.view", async () => {
    const seen = capture("post", TEMPLATES_URL, () => HttpResponse.json(templateList([])));
    serveUserWith(["enquiries.view", "itineraries.create"]);
    serveEnquiry();
    await openEnquiry();

    expect(screen.queryByRole("button", { name: "New itinerary" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Start from template" })).not.toBeInTheDocument();
    expect(seen.body).toBeUndefined();
  });
});
