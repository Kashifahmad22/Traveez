import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { ENQUIRY_ONE } from "@/test/enquiry-fixtures";
import {
  ITINERARY_ONE,
  ITINERARY_TWO,
  itineraryDetail,
  itinerarySummary,
} from "@/test/itinerary-fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { ITINERARIES_URL } from "@/test/msw/itinerary-handlers";
import { FORBIDDEN_MESSAGE } from "@/components/states/forbidden-state";
import {
  openEnquiry,
  serveEnquiry,
  serveUserWith,
} from "@/features/enquiries/enquiry-test-helpers";
import { itineraryEditorPath } from "../paths";

registerMswLifecycle();

const OPTION_A = "Option A – Goa weekend";
const OPTION_B = "Option B – Gokarna beach";

function options() {
  return [
    itinerarySummary({ id: ITINERARY_ONE, optionNo: 1, title: "Goa weekend" }),
    itinerarySummary({ id: ITINERARY_TWO, optionNo: 2, title: "Gokarna beach", dayCount: 1 }),
  ];
}

/** Serves the enquiry with a list handler of its own; the list request is recorded for assertions. */
function serveOptions(items = options(), extra: Parameters<typeof serveEnquiry>[0] = []) {
  const queries: string[] = [];
  serveEnquiry(
    [
      ...extra,
      http.get(ITINERARIES_URL, ({ request }) => {
        const url = new URL(request.url);
        queries.push(url.search);
        const archived = url.searchParams.get("includeArchived") === "true";
        return HttpResponse.json({ items: items.filter((i) => archived || !i.archived) });
      }),
    ],
    {},
  );
  return queries;
}

describe("enquiry itineraries: list", () => {
  it("lists every option labelled by its letter and title", async () => {
    const queries = serveOptions();
    await openEnquiry();
    expect(await screen.findByRole("link", { name: OPTION_A })).toHaveAttribute(
      "href",
      itineraryEditorPath(ITINERARY_ONE),
    );
    expect(screen.getByRole("link", { name: OPTION_B })).toBeInTheDocument();
    expect(queries).toContain(`?enquiryId=${ENQUIRY_ONE}`);
  });

  it("asks for archived options only when the toggle is on", async () => {
    const user = userEvent.setup();
    const queries = serveOptions([
      ...options(),
      itinerarySummary({
        id: "01970000-0000-7000-8000-000000009003",
        optionNo: 3,
        title: "Old plan",
        archived: true,
      }),
    ]);
    await openEnquiry();
    await screen.findByRole("link", { name: OPTION_A });
    expect(screen.queryByText("Archived")).not.toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Show archived" }));
    expect(await screen.findByText("Archived")).toBeInTheDocument();
    await waitFor(() =>
      expect(queries).toContain(`?enquiryId=${ENQUIRY_ONE}&includeArchived=true`),
    );
  });

  it("shows the empty state when the enquiry has no options", async () => {
    serveOptions([]);
    await openEnquiry();
    expect(await screen.findByText("No itinerary options yet.")).toBeInTheDocument();
  });

  it("shows an error with Retry and recovers on Retry", async () => {
    let calls = 0;
    serveOptions(undefined, [
      http.get(ITINERARIES_URL, () => {
        calls += 1;
        if (calls <= 3) return problem(500, "INTERNAL_ERROR");
        return HttpResponse.json({ items: options() });
      }),
    ]);
    const user = userEvent.setup();
    await openEnquiry();
    await user.click(await screen.findByRole("button", { name: "Retry" }, { timeout: 8000 }));
    expect(await screen.findByRole("link", { name: OPTION_A })).toBeInTheDocument();
  });

  it("hides the section for a user without itineraries.view", async () => {
    serveUserWith(["enquiries.view"]);
    serveOptions();
    await openEnquiry();
    expect(screen.queryByRole("heading", { name: "Itineraries" })).not.toBeInTheDocument();
  });

  it("shows the server's forbidden state when the option list is refused", async () => {
    serveOptions(undefined, [http.get(ITINERARIES_URL, () => problem(403, "FORBIDDEN"))]);
    await openEnquiry();
    const section = await screen.findByRole("region", { name: "Itineraries" });
    expect(await within(section).findByText(FORBIDDEN_MESSAGE)).toBeInTheDocument();
  });
});

describe("enquiry itineraries: create", () => {
  it("prefills the form from the enquiry, checks it, then opens the new option", async () => {
    const user = userEvent.setup();
    serveOptions([]);
    let body: Record<string, unknown> | undefined;
    server.use(
      http.post(ITINERARIES_URL, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          itineraryDetail({ id: ITINERARY_TWO, optionNo: 1, title: "Goa" }),
          { status: 201 },
        );
      }),
      http.get(`${ITINERARIES_URL}/${ITINERARY_TWO}`, () =>
        HttpResponse.json(
          itineraryDetail({ id: ITINERARY_TWO, optionNo: 1, title: "Goa", days: [] }),
        ),
      ),
    );
    await openEnquiry();
    await user.click(await screen.findByRole("button", { name: "New itinerary" }));
    const dialog = await screen.findByRole("dialog", { name: "New itinerary option" });
    expect(within(dialog).getByLabelText("Option title")).toHaveValue("Goa");
    expect(within(dialog).getByRole("list", { name: "Destinations chosen" })).toHaveTextContent(
      "Goa",
    );
    expect(within(dialog).getByRole("combobox", { name: "Destinations" })).toHaveValue("");
    expect(within(dialog).getByLabelText("Nights")).toHaveValue("4");
    expect(within(dialog).getByLabelText("Child ages (comma separated)")).toHaveValue("7");

    await user.clear(within(dialog).getByLabelText("Nights"));
    await user.type(within(dialog).getByLabelText("Nights"), "four");
    await user.click(within(dialog).getByRole("button", { name: "Create option" }));
    expect(await within(dialog).findByText("Enter a whole number.")).toBeInTheDocument();
    expect(body).toBeUndefined();

    await user.clear(within(dialog).getByLabelText("Nights"));
    await user.type(within(dialog).getByLabelText("Nights"), "4");
    await user.click(within(dialog).getByRole("button", { name: "Create option" }));
    await waitFor(() => expect(body).toBeDefined());
    expect(body).toEqual({
      enquiryId: ENQUIRY_ONE,
      title: "Goa",
      destinations: ["Goa"],
      travelStart: "2027-03-10",
      travelEnd: "2027-03-14",
      nights: 4,
      adults: 2,
      childAges: [7],
      infants: 0,
      inclusions: [],
      exclusions: [],
    });
    expect(
      await screen.findByRole("heading", { level: 1, name: "Option A – Goa" }),
    ).toBeInTheDocument();
  });

  it("is disabled for an archived enquiry", async () => {
    serveEnquiry([], { archived: true });
    await openEnquiry();
    expect(await screen.findByRole("button", { name: "New itinerary" })).toBeDisabled();
  });
});

describe("enquiry itineraries: duplicate", () => {
  it("copies an option as a new option and opens the copy", async () => {
    const user = userEvent.setup();
    serveOptions(options().slice(0, 1));
    let duplicated = 0;
    server.use(
      http.post(`${ITINERARIES_URL}/${ITINERARY_ONE}/duplicate`, () => {
        duplicated += 1;
        return HttpResponse.json(
          itineraryDetail({ id: ITINERARY_TWO, optionNo: 2, title: "Goa weekend" }),
          {
            status: 201,
          },
        );
      }),
      http.get(`${ITINERARIES_URL}/${ITINERARY_TWO}`, () =>
        HttpResponse.json(
          itineraryDetail({ id: ITINERARY_TWO, optionNo: 2, title: "Goa weekend" }),
        ),
      ),
    );
    await openEnquiry();
    await user.click(
      await screen.findByRole("button", { name: `Duplicate ${OPTION_A} as new option` }),
    );
    expect(
      await screen.findByRole("heading", { level: 1, name: "Option B – Goa weekend" }),
    ).toBeInTheDocument();
    expect(duplicated).toBe(1);
  });
});
