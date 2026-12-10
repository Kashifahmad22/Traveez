import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { customerCsv, csvResponseInit } from "@/test/crm-management-fixtures";
import { customerPage, customerSummary, CUSTOMER_ONE } from "@/test/customer-fixtures";
import { makeGrantedUser } from "@/test/fixtures";
import { API, customerDefaultHandlers } from "@/test/msw/customer-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { EXPORT_FORBIDDEN_MESSAGE } from "../exports/export-messages";

registerMswLifecycle();

const EXPORT = `${API}/customers/export`;
const SAVED_NAME = "customers-2026-12-10.csv";

/** Downloads the test saves: the file name, and the bytes the blob held. */
const downloads: { name: string; blob: Blob }[] = [];
let clicked = 0;

beforeEach(() => {
  downloads.length = 0;
  clicked = 0;
  // jsdom has no object URLs; the click on the temporary link is captured instead of navigating.
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    writable: true,
    value: vi.fn((blob: Blob) => {
      downloads.push({ name: "", blob });
      return "blob:test-download";
    }),
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicked += 1;
    const last = downloads[downloads.length - 1];
    if (last) last.name = this.download;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function serveList() {
  server.use(...customerDefaultHandlers());
  server.use(
    http.get(`${API}/customers`, () =>
      HttpResponse.json(customerPage([customerSummary({ id: CUSTOMER_ONE })])),
    ),
  );
}

describe("customer list: Export CSV", () => {
  it("offers Export CSV to holders of customers.export", async () => {
    serveList();
    renderApp("/sales/customers");
    expect(await screen.findByRole("button", { name: "Export CSV" })).toBeInTheDocument();
  });

  it("hides Export CSV from users without customers.export", async () => {
    serveList();
    server.use(http.get(`${API}/me`, () => HttpResponse.json(makeGrantedUser(["customers.view"]))));
    renderApp("/sales/customers");
    await screen.findByRole("heading", { name: "Customers" });
    expect(screen.queryByRole("button", { name: "Export CSV" })).toBeNull();
  });

  it("sends the list filters (no page, page size or sort) and saves the server's file under its own name", async () => {
    serveList();
    const seen = { params: new URLSearchParams() };
    server.use(
      http.get(EXPORT, ({ request }) => {
        seen.params = new URL(request.url).searchParams;
        return new HttpResponse(customerCsv(), csvResponseInit(SAVED_NAME));
      }),
    );
    const user = userEvent.setup();
    renderApp(
      "/sales/customers?q=meera&type=INDIVIDUAL&lifecycle=PROSPECT&archived=1&page=2&sort=displayName",
    );
    await user.click(await screen.findByRole("button", { name: "Export CSV" }));

    expect(await screen.findByText(`Downloaded ${SAVED_NAME}.`)).toBeInTheDocument();
    expect(Object.fromEntries(seen.params)).toEqual({
      q: "meera",
      type: "INDIVIDUAL",
      lifecycle: "PROSPECT",
      includeArchived: "true",
    });
    expect(clicked).toBe(1);
    expect(downloads[0]?.name).toBe(SAVED_NAME);
    expect(await downloads[0]?.blob.text()).toBe(customerCsv());
  });

  it("says too many rows when the export is refused for size, and saves nothing", async () => {
    serveList();
    server.use(
      http.get(EXPORT, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "export_too_large", message: "server text" }],
        }),
      ),
    );
    const user = userEvent.setup();
    renderApp("/sales/customers");
    await user.click(await screen.findByRole("button", { name: "Export CSV" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Too many rows — narrow the filters (max 10,000).",
    );
    expect(clicked).toBe(0);
  });

  it("explains a 403 from the export without server text", async () => {
    serveList();
    server.use(http.get(EXPORT, () => problem(403, "FORBIDDEN")));
    const user = userEvent.setup();
    renderApp("/sales/customers");
    await user.click(await screen.findByRole("button", { name: "Export CSV" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(EXPORT_FORBIDDEN_MESSAGE);
    expect(clicked).toBe(0);
  });

  it("does not save a response whose content type is not CSV", async () => {
    serveList();
    server.use(
      http.get(EXPORT, () =>
        HttpResponse.json(
          { items: [] },
          { headers: { "Content-Disposition": 'attachment; filename="customers-2026-12-10.csv"' } },
        ),
      ),
    );
    const user = userEvent.setup();
    renderApp("/sales/customers");
    await user.click(await screen.findByRole("button", { name: "Export CSV" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The export failed. Try again.");
    expect(clicked).toBe(0);
  });
});
