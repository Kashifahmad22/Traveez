import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QUOTATION_WHATSAPP_ATTACH_NOTICE, type QuotationDetail } from "@ghar/contracts";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { problem } from "@/test/msw/problems";
import {
  costingDraftVersion,
  quotationDetail,
  quotationPdf,
  quotationShare,
  QUOTATION_ONE,
  salesVersion,
  whatsappResult,
} from "@/test/quotation-fixtures";
import {
  MARK_SHARED_URL,
  openQuotation,
  pdfResponse,
  PDF_URL,
  serveQuotation,
  stubObjectUrls,
  WHATSAPP_URL,
} from "../quotation-test-helpers";
import { NOTHING_APPROVED_MESSAGE } from "./share-panel";

registerMswLifecycle();

const SHARING_OK = {
  versionNo: 1,
  validUntil: "2027-01-31",
  expired: false,
  pdf: null,
  canShare: true,
};

function withSharing(sharing: QuotationDetail["sharing"], extra: Partial<QuotationDetail> = {}) {
  return quotationDetail({ allowedActions: [], current: salesVersion(), sharing, ...extra });
}

const DATE_TIME = /\d{2} [A-Z][a-z]{2} \d{4}/;

let stubs: ReturnType<typeof stubObjectUrls>;
beforeEach(() => {
  stubs = stubObjectUrls();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("share panel: states", () => {
  it("shows only the explanation when nothing is approved, with no sharing controls", async () => {
    serveQuotation(withSharing(null, { current: costingDraftVersion() }));
    await openQuotation();
    expect(await screen.findByText(NOTHING_APPROVED_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Share on WhatsApp" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generate PDF" })).not.toBeInTheDocument();
  });

  it("shows the latest approved version, its validity and the PDF status", async () => {
    serveQuotation(withSharing({ ...SHARING_OK, pdf: quotationPdf() }));
    await openQuotation();
    const share = screen.getByRole("region", { name: "Share" });
    expect(within(share).getByText("Version 1 (latest approved)")).toBeInTheDocument();
    expect(within(share).getByText("Valid until 31 Jan 2027")).toBeInTheDocument();
    expect(within(share).getByRole("button", { name: "Preview PDF" })).toBeInTheDocument();
    expect(within(share).getByText(/fixed for this version/)).toBeInTheDocument();
  });

  it("says 'No validity date' when the version has none", async () => {
    serveQuotation(withSharing({ ...SHARING_OK, validUntil: null }));
    await openQuotation();
    expect(await screen.findByText("No validity date")).toBeInTheDocument();
  });

  it("marks an expired version and disables sharing until it is revised", async () => {
    serveQuotation(withSharing({ ...SHARING_OK, expired: true, pdf: quotationPdf() }));
    await openQuotation();
    expect(await screen.findByText("Expired")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Share on WhatsApp" })).toBeDisabled();
    expect(
      screen.getByText(
        "This version has passed its validity date. Revise the quotation to share it again.",
      ),
    ).toBeInTheDocument();
  });

  it("disables sharing when the API says canShare is false", async () => {
    serveQuotation(withSharing({ ...SHARING_OK, canShare: false, pdf: quotationPdf() }));
    await openQuotation();
    expect(await screen.findByRole("button", { name: "Share on WhatsApp" })).toBeDisabled();
  });

  it("asks for the PDF before sharing when none exists yet", async () => {
    serveQuotation(withSharing(SHARING_OK));
    await openQuotation();
    expect(await screen.findByRole("button", { name: "Share on WhatsApp" })).toBeDisabled();
    expect(screen.getByText("Generate the PDF before sharing.")).toBeInTheDocument();
  });
});

describe("share panel: PDF", () => {
  it("generates the PDF once, then previews it through the blob endpoint", async () => {
    const user = userEvent.setup();
    serveQuotation(withSharing(SHARING_OK));
    let generated = 0;
    let blobCalls = 0;
    server.use(
      http.post(`${PDF_URL(QUOTATION_ONE, 1)}`, () => {
        generated += 1;
        return HttpResponse.json({ pdf: quotationPdf(), created: true }, { status: 201 });
      }),
      http.get(PDF_URL(QUOTATION_ONE, 1), () => {
        blobCalls += 1;
        return pdfResponse();
      }),
    );
    await openQuotation();
    await user.click(await screen.findByRole("button", { name: "Generate PDF" }));
    await waitFor(() => expect(generated).toBe(1));
    expect(await screen.findByRole("button", { name: "Preview PDF" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Preview PDF" }));
    const frame = await screen.findByTitle("Quotation PDF preview");
    expect(frame.getAttribute("src")).toMatch(/^blob:/);
    expect(blobCalls).toBe(1);
    expect(stubs.create).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Close preview" }));
    expect(stubs.revoke).toHaveBeenCalledWith(frame.getAttribute("src"));
    expect(screen.queryByTitle("Quotation PDF preview")).not.toBeInTheDocument();
  });

  it("downloads the same blob as <number>-v<n>.pdf", async () => {
    const user = userEvent.setup();
    serveQuotation(withSharing({ ...SHARING_OK, pdf: quotationPdf() }));
    server.use(http.get(PDF_URL(QUOTATION_ONE, 1), () => pdfResponse()));
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    await openQuotation();
    await user.click(await screen.findByRole("button", { name: "Download PDF" }));
    await waitFor(() => expect(names).toEqual(["Q-2026-0001-v1.pdf"]));
    expect(stubs.create).toHaveBeenCalledTimes(1);
  });

  it("shows the server's failure in plain words when the PDF cannot be fetched", async () => {
    const user = userEvent.setup();
    serveQuotation(withSharing({ ...SHARING_OK, pdf: quotationPdf() }));
    server.use(http.get(PDF_URL(QUOTATION_ONE, 1), () => problem(404, "NOT_FOUND")));
    await openQuotation();
    await user.click(await screen.findByRole("button", { name: "Download PDF" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Quotation not found or not available to you.",
    );
  });
});

describe("share panel: WhatsApp dialog", () => {
  it("prepares the share with the primary number by default and shows the notice verbatim", async () => {
    const user = userEvent.setup();
    serveQuotation(withSharing({ ...SHARING_OK, pdf: quotationPdf() }));
    const bodies: unknown[] = [];
    server.use(
      http.post(WHATSAPP_URL(QUOTATION_ONE, 1), async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(whatsappResult(), { status: 201 });
      }),
    );
    await openQuotation();
    await user.click(await screen.findByRole("button", { name: "Share on WhatsApp" }));
    const dialog = await screen.findByRole("dialog", { name: "Share on WhatsApp" });
    await user.click(within(dialog).getByRole("button", { name: "Prepare WhatsApp message" }));
    expect(await within(dialog).findByText(QUOTATION_WHATSAPP_ATTACH_NOTICE)).toBeInTheDocument();
    expect(
      within(dialog).getByText(/Hello Meera, here is quotation Q-2026-0001/),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Download PDF" })).toBeInTheDocument();
    expect(bodies).toEqual([{}]);
  });

  it("sends an alternate number when one is chosen", async () => {
    const user = userEvent.setup();
    serveQuotation(withSharing({ ...SHARING_OK, pdf: quotationPdf() }));
    const bodies: unknown[] = [];
    server.use(
      http.post(WHATSAPP_URL(QUOTATION_ONE, 1), async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(whatsappResult(), { status: 201 });
      }),
    );
    await openQuotation();
    await user.click(await screen.findByRole("button", { name: "Share on WhatsApp" }));
    const dialog = await screen.findByRole("dialog", { name: "Share on WhatsApp" });
    await user.selectOptions(await within(dialog).findByLabelText("Send to"), "+919811122233");
    await user.click(within(dialog).getByRole("button", { name: "Prepare WhatsApp message" }));
    await waitFor(() => expect(bodies).toEqual([{ phoneE164: "+919811122233" }]));
  });

  it("opens WhatsApp with window.open, noopener and noreferrer, then records the confirmation", async () => {
    const user = userEvent.setup();
    serveQuotation(withSharing({ ...SHARING_OK, pdf: quotationPdf() }));
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    let marked = 0;
    server.use(
      http.post(WHATSAPP_URL(QUOTATION_ONE, 1), () =>
        HttpResponse.json(whatsappResult(), { status: 201 }),
      ),
      http.post(MARK_SHARED_URL(QUOTATION_ONE, quotationShare().id), () => {
        marked += 1;
        return HttpResponse.json(
          quotationShare({
            status: "MARKED_SHARED",
            markedSharedAt: "2026-12-09T11:00:00.000Z",
            markedSharedBy: {
              employeeId: "01970000-0000-7000-8000-000000000002",
              name: "Asha Verma",
            },
          }),
        );
      }),
    );
    await openQuotation();
    await user.click(await screen.findByRole("button", { name: "Share on WhatsApp" }));
    const dialog = await screen.findByRole("dialog", { name: "Share on WhatsApp" });
    await user.click(within(dialog).getByRole("button", { name: "Prepare WhatsApp message" }));
    await user.click(await within(dialog).findByRole("button", { name: "Open WhatsApp" }));
    const [url, target, features] = open.mock.calls[0] ?? [];
    expect(url).toBe(whatsappResult().waLink);
    expect(String(url).startsWith("https://wa.me/919876543210?text=")).toBe(true);
    expect(target).toBe("_blank");
    expect(String(features)).toContain("noopener");
    expect(String(features)).toContain("noreferrer");

    await user.click(within(dialog).getByRole("button", { name: "I've sent it in WhatsApp" }));
    await waitFor(() => expect(marked).toBe(1));
    expect(await within(dialog).findByText(/not a delivery receipt/)).toBeInTheDocument();
  });

  it("never claims delivery in the share history", async () => {
    serveQuotation(withSharing({ ...SHARING_OK, pdf: quotationPdf() }), [], {
      shares: [
        quotationShare({ id: "01970000-0000-7000-8000-000000007301", status: "LINK_GENERATED" }),
        quotationShare({
          id: "01970000-0000-7000-8000-000000007302",
          status: "MARKED_SHARED",
          markedSharedAt: "2026-12-09T11:00:00.000Z",
          markedSharedBy: {
            employeeId: "01970000-0000-7000-8000-000000000002",
            name: "Asha Verma",
          },
        }),
      ],
    });
    await openQuotation();
    const history = await screen.findByRole("list", { name: "Share history" });
    expect(
      within(history).getByText("WhatsApp opened with message — not confirmed"),
    ).toBeInTheDocument();
    expect(
      within(history).getByText(/Marked as sent by Asha Verma on .* \(not a delivery receipt\)/),
    ).toBeInTheDocument();
    expect(within(history).getAllByText(/\+91\*{6}3210/).length).toBeGreaterThan(0);
    // "not a delivery receipt" is the mandated disclaimer; a claim of delivery or read would be wrong.
    expect(history.textContent ?? "").not.toMatch(/delivered|\bread\b|\bseen\b|\bdelivers\b/i);
    expect(DATE_TIME.test(history.textContent ?? "")).toBe(true);
  });

  it("shows the error copy when the share cannot be prepared", async () => {
    const user = userEvent.setup();
    serveQuotation(withSharing({ ...SHARING_OK, pdf: quotationPdf() }));
    server.use(
      http.post(WHATSAPP_URL(QUOTATION_ONE, 1), () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "quotation_expired", message: "x" }],
        }),
      ),
    );
    await openQuotation();
    await user.click(await screen.findByRole("button", { name: "Share on WhatsApp" }));
    const dialog = await screen.findByRole("dialog", { name: "Share on WhatsApp" });
    await user.click(within(dialog).getByRole("button", { name: "Prepare WhatsApp message" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("passed its validity date");
  });
});

describe("share panel: older approved versions", () => {
  it("offers the PDF but no share button for an older approved version", async () => {
    const user = userEvent.setup();
    const older = salesVersion({ versionNo: 1, state: "APPROVED" });
    serveQuotation(
      quotationDetail({
        allowedActions: [],
        current: costingDraftVersion({ state: "DRAFT", versionNo: 2 }),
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
        sharing: null,
      }),
      [],
      { versions: { 1: older } },
    );
    await openQuotation();
    await user.click(screen.getByRole("button", { name: /Version 1/ }));
    expect(await screen.findByRole("button", { name: "Generate PDF" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Share on WhatsApp" })).not.toBeInTheDocument();
  });
});
