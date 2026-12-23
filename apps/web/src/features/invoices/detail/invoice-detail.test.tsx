import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderApp } from "@/test/render-app";
import { formatPaiseInr } from "@/features/quotations/money";
import { creditNote, invoiceDetail } from "@/test/invoice-fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { serveStaff } from "@/features/payments/payment-test-helpers";
import {
  INVOICE_PERMISSIONS,
  INVOICE_SENSITIVE,
  INVOICE_URL,
  UUID,
  TODAY,
} from "../invoice-test-helpers";
import { INVOICE_ONE } from "@/test/invoice-fixtures";

registerMswLifecycle();

const DETAIL_PATH = `/finance/invoices/${INVOICE_ONE}`;
const CREDIT_URL = `${INVOICE_URL(INVOICE_ONE)}/credit-notes`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-23T06:00:00.000Z"));
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    writable: true,
    value: vi.fn(() => "blob:x"),
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  vi.useRealTimers();
});

async function openDetail(
  detail = invoiceDetail(),
  permissions: readonly string[] = INVOICE_PERMISSIONS,
  sensitive: readonly string[] = INVOICE_SENSITIVE,
) {
  serveStaff(permissions, sensitive);
  server.use(http.get(INVOICE_URL(detail.id), () => HttpResponse.json(detail)));
  renderApp(`/finance/invoices/${detail.id}`);
  return screen.findByRole("heading", { level: 1, name: `Invoice ${detail.number}` });
}

describe("invoice detail rendering", () => {
  it("shows the draft banner with the server's title and the estimate note", async () => {
    await openDetail();
    const banner = screen.getByRole("note");
    expect(within(banner).getByText("Draft invoice — not a tax invoice")).toBeInTheDocument();
    expect(
      within(banner).getByText("Drafts are not tax invoices until your CA signs off."),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Estimate: the pricing rules/)).toBeInTheDocument();
  });

  it("omits the draft banner for a tax invoice", async () => {
    await openDetail(
      invoiceDetail({
        draft: false,
        documentTitle: "Tax invoice",
        estimate: false,
        number: "INV/2026-27/0001",
      }),
    );
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(screen.queryByText(/^Estimate:/)).not.toBeInTheDocument();
  });

  it("shows seller, buyer, place of supply and supply model as the server returned them", async () => {
    await openDetail();
    const seller = screen.getByRole("region", { name: "Seller" });
    expect(within(seller).getByText("Ghar Beyond Travels Private Limited")).toBeInTheDocument();
    expect(within(seller).getByText("27AABCU9603R1ZX")).toBeInTheDocument();
    expect(within(seller).getByText("12 MG Road, Pune, 411001")).toBeInTheDocument();
    const buyer = screen.getByRole("region", { name: "Buyer" });
    expect(within(buyer).getByText("Meera Iyer")).toBeInTheDocument();
    expect(within(buyer).getByText("Individual")).toBeInTheDocument();
    expect(screen.getByText("Tour package (no input credit)")).toBeInTheDocument();
  });

  it("shows the lines table, tax summary, totals, credited and balance from the server", async () => {
    await openDetail(
      invoiceDetail({
        creditedPaise: "100000",
        balancePaise: "950000",
        status: "PARTIALLY_CREDITED",
      }),
    );
    const lines = screen.getByRole("table", { name: "Invoice lines" });
    expect(within(lines).getByText("Hotel stay, Goa (2 nights)")).toBeInTheDocument();
    expect(within(lines).getByText("996311")).toBeInTheDocument();
    expect(within(lines).getByText("CGST 2.50% ₹250.00")).toBeInTheDocument();
    const summary = screen.getByRole("table", { name: "Tax summary" });
    expect(within(summary).getByText("CGST")).toBeInTheDocument();
    expect(within(summary).getAllByText(formatPaiseInr("25000"))).toHaveLength(2);
    expect(screen.getByText(formatPaiseInr("100000"))).toBeInTheDocument();
    expect(screen.getByText(formatPaiseInr("950000"))).toBeInTheDocument();
    expect(screen.getByText("Partly credited")).toBeInTheDocument();
  });

  it("shows the credit notes with their PDF buttons", async () => {
    await openDetail(invoiceDetail({ creditNotes: [creditNote()] }));
    const table = screen.getByRole("table", { name: "Credit notes" });
    const row = within(table).getByRole("row", { name: /DCN\/2026-27\/0001/ });
    expect(within(row).getByText("Part amount")).toBeInTheDocument();
    expect(within(row).getByText("Client dropped one night")).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Download PDF" })).toBeInTheDocument();
  });

  it("shows the issue button only when allowedActions includes credit_note", async () => {
    await openDetail(invoiceDetail({ allowedActions: [] }));
    expect(screen.queryByRole("button", { name: "Issue credit note" })).not.toBeInTheDocument();
  });

  it("does not open the invoice without the sensitive key (route guard), and does not ask the API", async () => {
    const seen: string[] = [];
    serveStaff(INVOICE_PERMISSIONS, []);
    server.use(
      http.get(INVOICE_URL(INVOICE_ONE), ({ request }) => {
        seen.push(new URL(request.url).pathname);
        return HttpResponse.json(invoiceDetail());
      }),
    );
    renderApp(DETAIL_PATH);
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: `Invoice ${invoiceDetail().number}` }),
      ).not.toBeInTheDocument(),
    );
    expect(seen).toEqual([]);
  });

  it("shows the access copy when the API refuses and names the sensitive key", async () => {
    serveStaff(INVOICE_PERMISSIONS, INVOICE_SENSITIVE);
    server.use(
      http.get(INVOICE_URL(INVOICE_ONE), () =>
        problem(403, "FORBIDDEN", { requiredPermission: "sensitive.customer_payments" }),
      ),
    );
    renderApp(DETAIL_PATH);
    expect(
      await screen.findByRole("heading", {
        name: "You need customer payments access to see this.",
      }),
    ).toBeInTheDocument();
  });

  it("shows the not-found copy for a missing or foreign invoice", async () => {
    serveStaff(INVOICE_PERMISSIONS, INVOICE_SENSITIVE);
    server.use(http.get(INVOICE_URL(INVOICE_ONE), () => problem(404, "NOT_FOUND")));
    renderApp(DETAIL_PATH);
    expect(
      await screen.findByRole("heading", { name: "Invoice not found or not available to you." }),
    ).toBeInTheDocument();
  });
});

describe("credit note dialog", () => {
  async function openCredit(detail = invoiceDetail()) {
    await openDetail(detail);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Issue credit note" }));
    return { user, dialog: await screen.findByRole("dialog", { name: "Issue credit note" }) };
  }

  function creditHandler(respond: (attempt: number) => Response) {
    const bodies: Record<string, unknown>[] = [];
    let attempt = 0;
    server.use(
      http.post(CREDIT_URL, async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        attempt += 1;
        return respond(attempt);
      }),
    );
    return bodies;
  }
  const ok = () =>
    HttpResponse.json(invoiceDetail({ creditNotes: [creditNote()] }), { status: 201 });

  it("issues a FULL note with no amount", async () => {
    const bodies = creditHandler(ok);
    const { user, dialog } = await openCredit();
    expect(within(dialog).queryByLabelText(/Amount/)).not.toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Reason"), "Client cancelled the trip");
    await user.click(within(dialog).getByRole("button", { name: "Issue credit note" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Credit note issued.");
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toEqual({
      idempotencyKey: expect.stringMatching(UUID),
      kind: "FULL",
      noteDate: TODAY,
      reason: "Client cancelled the trip",
    });
    expect(bodies[0]).not.toHaveProperty("amountPaise");
  });

  it("issues a PARTIAL note with the amount as integer paise text", async () => {
    const bodies = creditHandler(ok);
    const { user, dialog } = await openCredit();
    await user.click(within(dialog).getByRole("radio", { name: "Part amount" }));
    await user.type(within(dialog).getByLabelText("Amount (₹, incl. GST)"), "1,000.50");
    await user.type(within(dialog).getByLabelText("Reason"), "One night dropped");
    await user.click(within(dialog).getByRole("button", { name: "Issue credit note" }));
    await screen.findByRole("status");
    expect(bodies[0]).toEqual({
      idempotencyKey: expect.stringMatching(UUID),
      kind: "PARTIAL",
      amountPaise: "100050",
      noteDate: TODAY,
      reason: "One night dropped",
    });
  });

  it("checks the reason length before sending", async () => {
    const bodies = creditHandler(ok);
    const { user, dialog } = await openCredit();
    await user.type(within(dialog).getByLabelText("Reason"), "abc");
    await user.click(within(dialog).getByRole("button", { name: "Issue credit note" }));
    expect(
      await within(dialog).findByText("Give a reason of at least 5 characters."),
    ).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
  });

  it("requires a positive amount for a part note", async () => {
    const bodies = creditHandler(ok);
    const { user, dialog } = await openCredit();
    await user.click(within(dialog).getByRole("radio", { name: "Part amount" }));
    await user.type(within(dialog).getByLabelText("Reason"), "One night dropped");
    await user.click(within(dialog).getByRole("button", { name: "Issue credit note" }));
    expect(await within(dialog).findByText("Enter an amount.")).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Amount (₹, incl. GST)"), "0");
    await user.click(within(dialog).getByRole("button", { name: "Issue credit note" }));
    expect(
      await within(dialog).findByText("The amount must be more than zero."),
    ).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
  });

  it("reuses the idempotency key on a retry of the same body", async () => {
    const bodies = creditHandler((attempt) =>
      attempt === 1 ? problem(500, "INTERNAL_ERROR") : ok(),
    );
    const { user, dialog } = await openCredit();
    await user.type(within(dialog).getByLabelText("Reason"), "Client cancelled the trip");
    await user.click(within(dialog).getByRole("button", { name: "Issue credit note" }));
    await within(dialog).findByRole("alert");
    await user.click(within(dialog).getByRole("button", { name: "Issue credit note" }));
    await screen.findByRole("status");
    expect(bodies).toHaveLength(2);
    expect(bodies[0]?.idempotencyKey).toBe(bodies[1]?.idempotencyKey);
  });

  it("maps exceeds_invoice_balance to plain words", async () => {
    creditHandler(() =>
      problem(422, "BUSINESS_RULE_VIOLATION", {
        fieldErrors: [{ path: "", code: "exceeds_invoice_balance", message: "x" }],
      }),
    );
    const { user, dialog } = await openCredit();
    await user.click(within(dialog).getByRole("radio", { name: "Part amount" }));
    await user.type(within(dialog).getByLabelText("Amount (₹, incl. GST)"), "99999");
    await user.type(within(dialog).getByLabelText("Reason"), "Too much");
    await user.click(within(dialog).getByRole("button", { name: "Issue credit note" }));
    expect(
      await within(dialog).findByText(
        "This amount is more than the balance on the invoice. Check the amount.",
      ),
    ).toBeInTheDocument();
  });

  it("maps invoice_fully_credited to plain words", async () => {
    creditHandler(() =>
      problem(422, "BUSINESS_RULE_VIOLATION", {
        fieldErrors: [{ path: "", code: "invoice_fully_credited", message: "x" }],
      }),
    );
    const { user, dialog } = await openCredit();
    await user.type(within(dialog).getByLabelText("Reason"), "Again please");
    await user.click(within(dialog).getByRole("button", { name: "Issue credit note" }));
    expect(
      await within(dialog).findByText(
        "This invoice is already fully credited, so no more credit notes can be issued.",
      ),
    ).toBeInTheDocument();
  });
});

describe("invoice PDF downloads", () => {
  it("downloads the invoice PDF through the API client", async () => {
    const seen: string[] = [];
    server.use(
      http.get(`${INVOICE_URL(INVOICE_ONE)}/pdf`, ({ request }) => {
        seen.push(new URL(request.url).pathname);
        return new HttpResponse("%PDF-1.4", {
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": 'attachment; filename="DINV-2026-27-0001.pdf"',
          },
        });
      }),
    );
    const user = userEvent.setup();
    await openDetail();
    const [download] = await screen.findAllByRole("button", { name: "Download PDF" });
    if (!download) throw new Error("No Download PDF button");
    await user.click(download);
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(1));
    expect(seen).toEqual([`/api/v1/invoices/${INVOICE_ONE}/pdf`]);
  });
});
