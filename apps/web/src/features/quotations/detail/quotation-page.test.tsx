import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { describe, expect, it } from "vitest";
import { registerMswLifecycle } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { problem } from "@/test/msw/problems";
import {
  costingApprovedVersion,
  costingDraftVersion,
  quotationDetail,
  QUOTATION_ONE,
  salesVersion,
} from "@/test/quotation-fixtures";
import {
  ALL_QUOTATION_KEYS,
  DETAIL_URL,
  openQuotation,
  serveQuotation,
  serveUserKeys,
} from "../quotation-test-helpers";
import { server } from "@/test/msw/server";
import { ITINERARY_ONE } from "@/test/itinerary-fixtures";
import { at } from "@/test/at";

registerMswLifecycle();

/** Sales-audience text must never carry cost-side words (D-055). */
const COST_WORDS = /\b(cost|costs|markup|margin|landed|supplier|net cost|potential ITC)\b/i;

async function versionRegion() {
  return screen.findByRole("region", { name: "Version 1" });
}

describe("quotation page: header and states", () => {
  it("shows number, option link, state, customer and owner", async () => {
    serveQuotation(quotationDetail({ allowedActions: [] }));
    await openQuotation();
    expect(
      screen.getByRole("heading", { level: 1, name: "Quotation Q-2026-0001" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Option A – Goa weekend" })).toHaveAttribute(
      "href",
      `/trips/itineraries/${ITINERARY_ONE}`,
    );
    expect(screen.getByRole("link", { name: "Open customer record" })).toBeInTheDocument();
    expect(screen.getAllByText("Asha Verma").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Approved").length).toBeGreaterThan(0);
  });

  it("shows the not-found copy when the quotation is missing or out of scope", async () => {
    server.use(http.get(DETAIL_URL(QUOTATION_ONE), () => problem(404, "NOT_FOUND")));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Quotation not found or not available to you",
    );
  });

  it("shows an error with Retry for a server failure", async () => {
    server.use(http.get(DETAIL_URL(QUOTATION_ONE), () => problem(500, "INTERNAL_ERROR")));
    renderPage();
    expect(
      await screen.findByRole("button", { name: "Retry" }, { timeout: 8000 }),
    ).toBeInTheDocument();
  });
});

function renderPage() {
  return renderApp(`/trips/quotations/${QUOTATION_ONE}`);
}

describe("quotation page: SALES and COSTING rendering", () => {
  it("renders a SALES version without any cost-side text", async () => {
    serveQuotation(quotationDetail({ allowedActions: [], current: salesVersion() }));
    await openQuotation();
    const region = await versionRegion();
    expect(within(region).getAllByText("Hotel stay, Goa beach resort").length).toBeGreaterThan(0);
    expect(within(region).getAllByText("₹12,000.00").length).toBeGreaterThan(0);
    expect(
      within(region).getByText(/Estimate: tax and totals are provisional/),
    ).toBeInTheDocument();
    expect(region.textContent ?? "").not.toMatch(COST_WORDS);
  });

  it("renders the COSTING version with cost inputs, landed cost and margin exactly as returned", async () => {
    serveQuotation(quotationDetail({ allowedActions: [], current: costingApprovedVersion() }));
    await openQuotation();
    const region = await versionRegion();
    expect(within(region).getAllByText("₹2,500.00").length).toBeGreaterThan(0);
    expect(within(region).getAllByText("₹10,000.00").length).toBeGreaterThan(0);
    expect(within(region).getAllByText("₹2,000.00").length).toBeGreaterThan(0);
    expect(within(region).getAllByText("20%").length).toBeGreaterThan(0);
    expect(within(region).getAllByText("16.66%").length).toBeGreaterThan(0);
    expect(
      within(region).getByText(/Tax rules used here are not yet approved/),
    ).toBeInTheDocument();
  });

  it("shows the version content: validity, inclusions, exclusions, terms and payment terms", async () => {
    serveQuotation(quotationDetail({ allowedActions: [] }));
    await openQuotation();
    const region = await versionRegion();
    expect(within(region).getByText("Breakfast daily")).toBeInTheDocument();
    expect(within(region).getByText("Personal expenses")).toBeInTheDocument();
    expect(
      within(region).getByText("30% advance, balance 7 days before travel."),
    ).toBeInTheDocument();
    expect(within(region).getByText(/31 Jan 2027/)).toBeInTheDocument();
  });
});

describe("quotation page: version history", () => {
  it("lists every version newest first and loads an older one read-only", async () => {
    const older = salesVersion({ versionNo: 1, state: "APPROVED" });
    serveQuotation(
      quotationDetail({
        allowedActions: ["edit_content", "revise"],
        current: costingDraftVersion(),
        versions: [
          {
            versionNo: 1,
            state: "APPROVED",
            createdAt: "2026-12-08T10:00:00.000Z",
            finalizedAt: "2026-12-08T10:00:00.000Z",
          },
          {
            versionNo: 2,
            state: "DRAFT",
            createdAt: "2026-12-09T10:00:00.000Z",
            finalizedAt: null,
          },
        ],
      }),
      [],
      { versions: { 1: older } },
    );
    const user = userEvent.setup();
    await openQuotation();
    const history = screen.getByRole("region", { name: "Versions" });
    const buttons = within(history).getAllByRole("button");
    expect(buttons[0]).toHaveTextContent("Version 2 (current)");
    expect(buttons[1]).toHaveTextContent("Version 1");

    await user.click(at(buttons, 1));
    expect(await screen.findByText(/Viewing version 1 read-only/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit content" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revise" })).not.toBeInTheDocument();
  });
});

describe("quotation page: allowedActions gating", () => {
  it("shows only the buttons the API allows", async () => {
    serveQuotation(
      quotationDetail({
        allowedActions: ["edit_content", "finalize"],
        current: costingDraftVersion(),
      }),
    );
    await openQuotation();
    expect(screen.getByRole("button", { name: "Edit content" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Finalise" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reject" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revise" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Price" })).not.toBeInTheDocument();
  });

  it("offers Price only to the COSTING audience", async () => {
    serveQuotation(quotationDetail({ allowedActions: ["price"], current: costingDraftVersion() }));
    await openQuotation();
    expect(screen.getByRole("button", { name: "Price" })).toBeInTheDocument();
  });

  it("does not offer Price on a SALES version even if the API lists it", async () => {
    serveQuotation(
      quotationDetail({ allowedActions: ["price"], current: salesVersion({ state: "DRAFT" }) }),
    );
    await openQuotation();
    expect(screen.queryByRole("button", { name: "Price" })).not.toBeInTheDocument();
  });

  it("says so when nothing is allowed", async () => {
    serveQuotation(quotationDetail({ allowedActions: [] }));
    await openQuotation();
    expect(
      screen.getByText("No actions are available on this version for your account."),
    ).toBeInTheDocument();
  });
});

describe("quotation page: permissions", () => {
  it("hides the customer link without customers.view", async () => {
    serveUserKeys(ALL_QUOTATION_KEYS.filter((k) => k !== "customers.view"));
    serveQuotation(quotationDetail({ allowedActions: [] }));
    await openQuotation();
    expect(screen.queryByRole("link", { name: "Open customer record" })).not.toBeInTheDocument();
  });
});

describe("quotation page: PDF controls", () => {
  it("shows no PDF controls for a draft or a pending version", async () => {
    serveQuotation(
      quotationDetail({ allowedActions: [], current: costingDraftVersion(), sharing: null }),
    );
    await openQuotation();
    expect(screen.queryByRole("button", { name: "Generate PDF" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download PDF" })).not.toBeInTheDocument();
  });
});
