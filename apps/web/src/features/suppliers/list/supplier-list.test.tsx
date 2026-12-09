import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse, type HttpHandler } from "msw";
import { describe, expect, it, vi } from "vitest";
import { FORBIDDEN_MESSAGE } from "@/components/states/forbidden-state";
import { makeGrantedUser } from "@/test/fixtures";
import { SUPPLIER_HOTEL_TWO, supplierPage, supplierSummary } from "@/test/supplier-fixtures";
import {
  HOTEL_BASE,
  OTHER_BASE,
  TRANSPORT_BASE,
  supplierDefaultHandlers,
} from "@/test/msw/supplier-handlers";
import { recordedRequests, resetRecordedRequests } from "@/test/msw/handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";

// First renders cold-start the router and shell; allow more than the default 5s under parallel load.
vi.setConfig({ testTimeout: 20_000 });

registerMswLifecycle();

const ME = "/api/v1/me";

/** Serves one family's list and records the query string of its last request. */
function serveList(
  base: string,
  items = [supplierSummary()],
  total = items.length,
  extra: HttpHandler[] = [],
) {
  const seen = { params: new URLSearchParams() };
  server.use(
    ...extra,
    http.get(base, ({ request }) => {
      seen.params = new URL(request.url).searchParams;
      return HttpResponse.json(supplierPage(items, total));
    }),
    ...supplierDefaultHandlers(),
  );
  return seen;
}

function asUser(keys: string[]) {
  server.use(http.get(ME, () => HttpResponse.json(makeGrantedUser(keys))));
}

/** Supplier list requests made during the test, as pathnames (GET only). */
function supplierPaths(): string[] {
  return recordedRequests
    .filter((r) => r.method === "GET")
    .map((r) => new URL(r.url).pathname)
    .filter((p) => /suppliers|vendors/.test(p));
}

describe("supplier list: states", () => {
  it("shows each row with contact, city, GST status and owner, and the server's total", async () => {
    serveList(
      HOTEL_BASE,
      [
        supplierSummary(),
        supplierSummary({
          id: SUPPLIER_HOTEL_TWO,
          name: "Hill Stay",
          city: "Shimla",
          gstVerification: "VERIFIED",
        }),
      ],
      42,
    );
    renderApp("/catalog/hotels");

    expect(await screen.findByRole("heading", { level: 1, name: "Hotel suppliers" })).toBeVisible();
    const row = (await screen.findByRole("link", { name: "Sea View Resort" })).closest("tr");
    expect(row).toHaveTextContent("Meera Nair");
    expect(row).toHaveTextContent("Goa");
    expect(row).toHaveTextContent("Unverified (entered, not checked)");
    expect(row).toHaveTextContent("Ravi Kumar");
    expect(screen.getByText("Showing 1–2 of 42")).toBeVisible();
    expect(screen.getByRole("link", { name: "Hill Stay" }).closest("tr")).toHaveTextContent(
      "Verified",
    );
  });

  it("says there are no suppliers yet when the list is empty", async () => {
    serveList(HOTEL_BASE, []);
    renderApp("/catalog/hotels");
    expect(await screen.findByText("No suppliers yet.")).toBeVisible();
  });

  it("says no suppliers match when a filter removes every row, and offers to clear filters", async () => {
    serveList(HOTEL_BASE, []);
    renderApp("/catalog/hotels?q=nothing");
    expect(await screen.findByText("No suppliers match these filters.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeVisible();
  });

  it("shows a retry after the automatic retries fail, and loads the rows on Retry", async () => {
    let calls = 0;
    server.use(
      http.get(HOTEL_BASE, () => {
        calls += 1;
        // One request plus two automatic retries (see lib/query-client.ts) all fail.
        if (calls <= 3) return problem(500, "INTERNAL");
        return HttpResponse.json(supplierPage([supplierSummary()]));
      }),
      ...supplierDefaultHandlers(),
    );
    renderApp("/catalog/hotels");
    await userEvent.click(await screen.findByRole("button", { name: "Retry" }, { timeout: 8000 }));
    expect(await screen.findByRole("link", { name: "Sea View Resort" })).toBeVisible();
  });

  it("shows the permission-denied view when the list answers 403", async () => {
    server.use(
      http.get(HOTEL_BASE, () => problem(403, "FORBIDDEN", { requiredPermission: "hotels.view" })),
      ...supplierDefaultHandlers(),
    );
    renderApp("/catalog/hotels");
    expect(await screen.findByText(FORBIDDEN_MESSAGE)).toBeVisible();
  });

  it("shows the permission-denied view on Transport without transport.view, and makes no transport call", async () => {
    asUser(["hotels.view"]);
    serveList(HOTEL_BASE, []);
    resetRecordedRequests();
    renderApp("/catalog/transport");
    expect(await screen.findByText(FORBIDDEN_MESSAGE)).toBeVisible();
    expect(supplierPaths()).toEqual([]);
  });
});

describe("supplier list: actions and family isolation", () => {
  it("offers New supplier only to a holder of the family's create key", async () => {
    asUser(["hotels.view"]);
    serveList(HOTEL_BASE, []);
    renderApp("/catalog/hotels");
    await screen.findByRole("heading", { level: 1, name: "Hotel suppliers" });
    expect(screen.queryByRole("link", { name: "New supplier" })).toBeNull();
  });

  it("links New supplier to the hotel create route for a holder of hotels.create", async () => {
    asUser(["hotels.view", "hotels.create"]);
    serveList(HOTEL_BASE, []);
    renderApp("/catalog/hotels");
    expect(await screen.findByRole("link", { name: "New supplier" })).toHaveAttribute(
      "href",
      "/catalog/hotels/new",
    );
  });

  it("the hotel screen calls only the hotel base, never transport or other suppliers", async () => {
    serveList(HOTEL_BASE, [supplierSummary()]);
    resetRecordedRequests();
    renderApp("/catalog/hotels");
    await screen.findByRole("link", { name: "Sea View Resort" });
    expect(supplierPaths()).toEqual(["/api/v1/hotel-suppliers"]);
  });

  it("the transport screen calls only the transport base", async () => {
    server.use(
      http.get(TRANSPORT_BASE, () => HttpResponse.json(supplierPage([]))),
      ...supplierDefaultHandlers(),
    );
    resetRecordedRequests();
    renderApp("/catalog/transport");
    await screen.findByText("No suppliers yet.");
    expect(supplierPaths()).toEqual(["/api/v1/transport/vendors"]);
  });

  it("the other-suppliers screen offers a category filter and sends the chosen category", async () => {
    const seen = serveList(OTHER_BASE, [
      supplierSummary({ category: "GUIDE", name: "City Guide Co" }),
    ]);
    renderApp("/catalog/suppliers");
    await userEvent.selectOptions(await screen.findByLabelText("Category"), "GUIDE");
    await waitFor(() => expect(seen.params.get("category")).toBe("GUIDE"));
    expect(new URL(window.location.href).searchParams.get("category")).toBe("GUIDE");
  });

  it("the hotel list has no category filter", async () => {
    serveList(HOTEL_BASE, []);
    renderApp("/catalog/hotels");
    await screen.findByText("No suppliers yet.");
    expect(screen.queryByLabelText("Category")).toBeNull();
  });
});

describe("supplier list: URL state", () => {
  it("reads the filters from the URL and sends them to the server", async () => {
    const seen = serveList(OTHER_BASE, []);
    renderApp("/catalog/suppliers?category=DMC&gst=VERIFIED&archived=1&sort=-updatedAt");
    await screen.findByText("No suppliers match these filters.");
    expect(seen.params.get("category")).toBe("DMC");
    expect(seen.params.get("gstVerification")).toBe("VERIFIED");
    expect(seen.params.get("includeArchived")).toBe("true");
    expect(seen.params.get("sort")).toBe("-updatedAt");
  });

  it("writes the search text into the URL after a pause", async () => {
    serveList(HOTEL_BASE, []);
    renderApp("/catalog/hotels");
    await screen.findByText("No suppliers yet.");
    await userEvent.type(screen.getByRole("searchbox", { name: "Search" }), "goa");
    await waitFor(() => expect(new URL(window.location.href).searchParams.get("q")).toBe("goa"));
  });
});
