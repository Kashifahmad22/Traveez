import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import { FORBIDDEN_MESSAGE } from "@/components/states/forbidden-state";
import {
  templateList,
  templateSummary,
  TEMPLATE_ONE,
  TEMPLATE_TWO,
} from "@/test/template-fixtures";
import { recordedRequests } from "@/test/msw/handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { templateDefaultHandlers, TEMPLATES_URL } from "@/test/msw/template-handlers";
import { renderApp } from "@/test/render-app";
import { serveUserWith } from "./template-test-helpers";
import { TEMPLATES_PATH } from "../paths";

registerMswLifecycle();

beforeEach(() => {
  server.use(...templateDefaultHandlers());
});

/** Serves the list and records each query string the list asked for. */
function serveTemplates(
  items = [
    templateSummary({
      id: TEMPLATE_TWO,
      name: "Kerala backwaters",
      destinations: ["Kerala"],
      dayCount: 3,
    }),
    templateSummary({ id: TEMPLATE_ONE, name: "Goa long weekend" }),
  ],
) {
  const queries: string[] = [];
  server.use(
    http.get(TEMPLATES_URL, ({ request }) => {
      const url = new URL(request.url);
      queries.push(url.search);
      const archived = url.searchParams.get("includeArchived") === "true";
      const q = url.searchParams.get("q")?.toLowerCase() ?? "";
      const visible = items.filter(
        (t) => (archived || !t.archived) && (q === "" || t.name.toLowerCase().includes(q)),
      );
      return HttpResponse.json(templateList(visible));
    }),
  );
  return queries;
}

describe("itinerary templates: list", () => {
  it("lists templates in the order the server gives (by name) with links to each detail", async () => {
    serveTemplates();
    renderApp(TEMPLATES_PATH);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Itinerary templates" }),
    ).toBeInTheDocument();
    const rows = await screen.findAllByRole("row");
    // The first row is the header.
    expect(
      within(rows[1] as HTMLElement).getByRole("link", { name: "Kerala backwaters" }),
    ).toHaveAttribute("href", `${TEMPLATES_PATH}/${TEMPLATE_TWO}`);
    expect(
      within(rows[2] as HTMLElement).getByRole("link", { name: "Goa long weekend" }),
    ).toHaveAttribute("href", `${TEMPLATES_PATH}/${TEMPLATE_ONE}`);
  });

  it("searches by name with q, after the user pauses typing", async () => {
    const user = userEvent.setup();
    const queries = serveTemplates();
    renderApp(TEMPLATES_PATH);
    await screen.findByRole("link", { name: "Goa long weekend" });

    await user.type(screen.getByRole("searchbox", { name: "Search templates" }), "goa");

    await waitFor(() =>
      expect(queries).toContain("?page=1&pageSize=25&q=goa&includeArchived=false"),
    );
    expect(await screen.findByRole("link", { name: "Goa long weekend" })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "Kerala backwaters" })).not.toBeInTheDocument(),
    );
  });

  it("hides archived templates until Show archived is ticked", async () => {
    const user = userEvent.setup();
    const queries = serveTemplates([
      templateSummary({ id: TEMPLATE_ONE, name: "Goa long weekend" }),
      templateSummary({
        id: TEMPLATE_TWO,
        name: "Old Ooty trip",
        archived: true,
        allowedActions: ["restore"],
      }),
    ]);
    renderApp(TEMPLATES_PATH);
    await screen.findByRole("link", { name: "Goa long weekend" });
    expect(screen.queryByRole("link", { name: "Old Ooty trip" })).not.toBeInTheDocument();
    expect(queries[0]).toContain("includeArchived=false");

    await user.click(screen.getByRole("checkbox", { name: "Show archived" }));

    expect(await screen.findByRole("link", { name: "Old Ooty trip" })).toBeInTheDocument();
    expect(screen.getByText("Archived")).toBeInTheDocument();
    expect(queries.at(-1)).toContain("includeArchived=true");
  });

  it("shows the empty state for no templates and for a search with no matches", async () => {
    const user = userEvent.setup();
    serveTemplates([]);
    renderApp(TEMPLATES_PATH);
    expect(
      await screen.findByText(
        "No templates yet. Save an itinerary option as a template to start the library.",
      ),
    ).toBeInTheDocument();

    await user.type(screen.getByRole("searchbox", { name: "Search templates" }), "zzz");
    expect(await screen.findByText("No templates match your search.")).toBeInTheDocument();
  });

  it("offers Retry after a failed load and recovers", async () => {
    const user = userEvent.setup();
    let calls = 0;
    server.use(
      http.get(TEMPLATES_URL, () => {
        calls += 1;
        // The first load and its two automatic retries fail; the user's Retry succeeds.
        if (calls <= 3) return problem(500, "INTERNAL_ERROR");
        return HttpResponse.json(templateList([templateSummary()]));
      }),
    );
    renderApp(TEMPLATES_PATH);
    await user.click(await screen.findByRole("button", { name: "Retry" }, { timeout: 10000 }));
    expect(await screen.findByRole("link", { name: "Goa long weekend" })).toBeInTheDocument();
  }, 20000);

  it("shows the nav link to the list for a user with itineraries.view", async () => {
    serveTemplates();
    renderApp("/");
    const link = await screen.findByRole("link", { name: "Itinerary templates" });
    expect(link).toHaveAttribute("href", TEMPLATES_PATH);
  });

  it("shows the forbidden state and makes no request without itineraries.view", async () => {
    serveTemplates();
    serveUserWith(["enquiries.view"]);
    renderApp(TEMPLATES_PATH);
    expect(await screen.findByText(FORBIDDEN_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Itinerary templates" })).not.toBeInTheDocument();
    expect(recordedRequests.some((r) => r.url.includes("/itinerary-templates"))).toBe(false);
  });
});
