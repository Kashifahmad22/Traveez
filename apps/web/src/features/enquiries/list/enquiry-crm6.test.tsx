import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enquiryCsv, csvResponseInit } from "@/test/crm-management-fixtures";
import { CUSTOMER_ONE, CUSTOMER_TWO } from "@/test/customer-fixtures";
import { enquirySummary, ENQUIRY_TWO, enquiryPage } from "@/test/enquiry-fixtures";
import { makeGrantedUser } from "@/test/fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { stubMatchMedia } from "@/test/match-media";
import { API } from "@/test/msw/customer-handlers";
import { ENQUIRIES_URL, serveList, serveUserWith } from "../enquiry-test-helpers";

registerMswLifecycle();

const EXPORT = `${API}/enquiries/export`;
const ROW = enquirySummary({
  id: ENQUIRY_TWO,
  customer: { id: CUSTOMER_ONE, displayName: "Meera Kapoor" },
});
const ROW_TWO = enquirySummary({
  customer: { id: CUSTOMER_TWO, displayName: "Vikram Rao" },
  status: "LOST",
});

const downloads: { name: string; blob: Blob }[] = [];
let clicked = 0;

beforeEach(() => {
  downloads.length = 0;
  clicked = 0;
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

/** Records the query of every list request; the test's own handlers come first. */
function captureList() {
  const seen = { params: new URLSearchParams() };
  serveList([ROW, ROW_TWO]);
  server.use(
    http.get(ENQUIRIES_URL, ({ request }) => {
      seen.params = new URL(request.url).searchParams;
      return HttpResponse.json(enquiryPage([ROW, ROW_TWO], 2));
    }),
  );
  return seen;
}

describe("enquiry list: stage and createdFrom (CRM-6)", () => {
  it("sends stage and createdFrom from the URL on the list request and says what the date means", async () => {
    const seen = captureList();
    renderApp("/sales/enquiries?stage=lead&createdFrom=2026-12-01");
    expect(
      await screen.findByText("Showing enquiries created since 01 Dec 2026."),
    ).toBeInTheDocument();
    expect(seen.params.get("stage")).toBe("lead");
    expect(seen.params.get("createdFrom")).toBe("2026-12-01");
  });

  it("offers Lead, Active and Closed in the stage select and sends the chosen stage", async () => {
    const seen = captureList();
    const user = userEvent.setup();
    renderApp("/sales/enquiries");
    await screen.findByRole("link", { name: "Meera Kapoor" });
    const stage = screen.getByLabelText("Stage");
    expect(Array.from((stage as HTMLSelectElement).options).map((o) => o.textContent)).toEqual([
      "All stages",
      "Lead",
      "Active",
      "Closed",
    ]);
    await user.selectOptions(stage, "active");
    await screen.findByRole("link", { name: "Meera Kapoor" });
    expect(seen.params.get("stage")).toBe("active");
  });

  it("ignores a stage value the contract does not know", async () => {
    const seen = captureList();
    renderApp("/sales/enquiries?stage=won");
    await screen.findByRole("link", { name: "Meera Kapoor" });
    expect(seen.params.has("stage")).toBe(false);
  });
});

describe("enquiry list: Export CSV (CRM-6)", () => {
  it("hides Export CSV without enquiries.export", async () => {
    serveUserWith(["enquiries.view"]);
    serveList([ROW]);
    renderApp("/sales/enquiries");
    await screen.findByRole("link", { name: "Meera Kapoor" });
    expect(screen.queryByRole("button", { name: "Export CSV" })).toBeNull();
  });

  it("exports the list filters (stage and createdFrom included) with no page, page size or sort", async () => {
    serveList([ROW]);
    const seen = { params: new URLSearchParams() };
    server.use(
      http.get(EXPORT, ({ request }) => {
        seen.params = new URL(request.url).searchParams;
        return new HttpResponse(enquiryCsv(), csvResponseInit("enquiries-2026-12-10.csv"));
      }),
    );
    const user = userEvent.setup();
    renderApp(
      "/sales/enquiries?stage=active&createdFrom=2026-12-01&status=QUALIFIED&page=3&sort=createdAt",
    );
    await user.click(await screen.findByRole("button", { name: "Export CSV" }));
    expect(await screen.findByText("Downloaded enquiries-2026-12-10.csv.")).toBeInTheDocument();
    expect(Object.fromEntries(seen.params)).toEqual({
      stage: "active",
      createdFrom: "2026-12-01",
      status: "QUALIFIED",
      includeArchived: "false",
    });
    expect(clicked).toBe(1);
    expect(downloads[0]?.name).toBe("enquiries-2026-12-10.csv");
    expect(await downloads[0]?.blob.text()).toBe(enquiryCsv());
  });

  it("says too many rows for a refused enquiry export", async () => {
    serveList([ROW]);
    server.use(
      http.get(EXPORT, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "export_too_large", message: "server text" }],
        }),
      ),
    );
    const user = userEvent.setup();
    renderApp("/sales/enquiries");
    await user.click(await screen.findByRole("button", { name: "Export CSV" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Too many rows — narrow the filters (max 10,000).",
    );
    expect(clicked).toBe(0);
  });
});

describe("enquiry list: a viewer with enquiries.view only", () => {
  it("sees the list, and no export button (see the key test above)", async () => {
    server.use(http.get(`${API}/me`, () => HttpResponse.json(makeGrantedUser(["enquiries.view"]))));
    serveList([ROW]);
    stubMatchMedia(false);
    renderApp("/sales/enquiries");
    expect(await screen.findByRole("link", { name: "Meera Kapoor" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Export CSV" })).toBeNull();
  });
});
