import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openBooking, serveBooking } from "@/features/bookings/booking-test-helpers";
import { serveStaff } from "@/features/payments/payment-test-helpers";
import { formatPaiseInr } from "@/features/quotations/money";
import { bookingDetail } from "@/test/booking-fixtures";
import { invoiceDetail, invoicePage, invoiceSummary } from "@/test/invoice-fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import {
  BOOKING_INVOICES_URL,
  INVOICES_URL,
  INVOICE_PERMISSIONS,
  TODAY,
  UUID,
  openInvoiceBooking,
} from "../invoice-test-helpers";

registerMswLifecycle();

beforeEach(() => {
  // Only Date is faked, so "today" in IST is fixed for the default invoice date.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-23T06:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

function section(): HTMLElement {
  return screen.getByRole("region", { name: "Invoice" });
}

/** Records every POST body to the booking's invoice route and answers with `respond`. */
function issueHandler(respond: (attempt: number) => Response) {
  const bodies: Record<string, unknown>[] = [];
  let attempt = 0;
  server.use(
    http.post(BOOKING_INVOICES_URL, async ({ request }) => {
      bodies.push((await request.json()) as Record<string, unknown>);
      attempt += 1;
      return respond(attempt);
    }),
  );
  return bodies;
}

const created = () => HttpResponse.json(invoiceDetail(), { status: 201 });

describe("invoice section states", () => {
  it("shows no invoice and the issue button when the booking has none", async () => {
    await openInvoiceBooking([]);
    expect(within(section()).getByText("No invoice yet.")).toBeInTheDocument();
    expect(
      within(section()).getByRole("button", { name: "Issue draft invoice" }),
    ).toBeInTheDocument();
  });

  it("shows an issued draft with server numbers, a draft badge and links", async () => {
    await openInvoiceBooking([invoiceSummary()]);
    const box = section();
    expect(within(box).getByText("DINV/2026-27/0001")).toBeInTheDocument();
    expect(within(box).getByText("Issued")).toBeInTheDocument();
    expect(within(box).getByText("Draft")).toBeInTheDocument();
    // Total and balance are both the server's 10,500.00 on a fresh draft.
    expect(within(box).getAllByText(formatPaiseInr("1050000"), { selector: "dd" })).toHaveLength(2);
    const link = within(box).getByRole("link", { name: "View invoice" });
    expect(link.getAttribute("href")).toMatch(
      /\/finance\/invoices\/01970000-0000-7000-8000-00000000a001$/,
    );
    expect(within(box).getByRole("button", { name: "Download PDF" })).toBeInTheDocument();
    expect(
      within(box).queryByRole("button", { name: "Issue draft invoice" }),
    ).not.toBeInTheDocument();
  });

  it("shows a credited invoice and allows a new draft", async () => {
    await openInvoiceBooking([
      invoiceSummary({
        status: "CREDITED",
        creditedPaise: "1050000",
        balancePaise: "0",
        draft: false,
      }),
    ]);
    const box = section();
    expect(within(box).getByText("Credited")).toBeInTheDocument();
    expect(within(box).queryByText("Draft")).not.toBeInTheDocument();
    expect(within(box).getByRole("button", { name: "Issue draft invoice" })).toBeInTheDocument();
  });

  it("shows a partly credited invoice without a new-draft button", async () => {
    await openInvoiceBooking([
      invoiceSummary({ status: "PARTIALLY_CREDITED", balancePaise: "500000" }),
    ]);
    expect(within(section()).getByText("Partly credited")).toBeInTheDocument();
    expect(
      within(section()).queryByRole("button", { name: "Issue draft invoice" }),
    ).not.toBeInTheDocument();
  });

  it("hides the section and makes no invoice request without the sensitive key", async () => {
    const seen: string[] = [];
    server.use(
      http.get(INVOICES_URL, ({ request }) => {
        seen.push(new URL(request.url).pathname);
        return HttpResponse.json(invoicePage([]));
      }),
    );
    serveStaff(INVOICE_PERMISSIONS, []);
    serveBooking(bookingDetail({ canEdit: false }));
    await openBooking();
    expect(screen.queryByRole("region", { name: "Invoice" })).not.toBeInTheDocument();
    expect(seen).toEqual([]);
  });

  it("hides the issue button without finance.create", async () => {
    await openInvoiceBooking([], ["bookings.view", "finance.view"]);
    expect(within(section()).getByText("No invoice yet.")).toBeInTheDocument();
    expect(
      within(section()).queryByRole("button", { name: "Issue draft invoice" }),
    ).not.toBeInTheDocument();
  });

  it("shows a plain-words note when the list is refused", async () => {
    await openInvoiceBooking(
      [],
      INVOICE_PERMISSIONS,
      ["sensitive.customer_payments"],
      [
        http.get(INVOICES_URL, () =>
          problem(403, "FORBIDDEN", { requiredPermission: "sensitive.customer_payments" }),
        ),
      ],
    );
    expect(
      within(section()).getByText("You do not have permission to see invoices on this booking."),
    ).toBeInTheDocument();
  });
});

describe("issue draft invoice dialog", () => {
  async function openIssue() {
    await openInvoiceBooking([]);
    const user = userEvent.setup();
    await user.click(within(section()).getByRole("button", { name: "Issue draft invoice" }));
    return { user, dialog: await screen.findByRole("dialog", { name: "Issue draft invoice" }) };
  }

  it("shows the draft note and defaults the invoice date to today", async () => {
    const { dialog } = await openIssue();
    expect(
      within(dialog).getByText("Drafts are not tax invoices until your CA signs off.", {
        selector: "p",
      }),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Invoice date")).toHaveValue(TODAY);
    expect(within(dialog).getByLabelText("Address line 2 (optional)")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("State (optional)")).toBeInTheDocument();
  });

  it("sends the date and the typed billing address, then confirms", async () => {
    const bodies = issueHandler(created);
    const { user, dialog } = await openIssue();
    await user.type(within(dialog).getByLabelText("Address line 1"), "12 MG Road");
    await user.type(within(dialog).getByLabelText("City"), "Pune");
    await user.selectOptions(within(dialog).getByLabelText("State (optional)"), "27");
    await user.type(within(dialog).getByLabelText("PIN code"), "411001");
    await user.click(within(dialog).getByRole("button", { name: "Issue invoice" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Draft invoice issued.");
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toEqual({
      idempotencyKey: expect.stringMatching(UUID),
      invoiceDate: TODAY,
      billingAddress: { line1: "12 MG Road", city: "Pune", stateCode: "27", pincode: "411001" },
    });
  });

  it("omits the address when none is typed", async () => {
    const bodies = issueHandler(created);
    const { user, dialog } = await openIssue();
    await user.click(within(dialog).getByRole("button", { name: "Issue invoice" }));
    await screen.findByRole("status");
    expect(bodies[0]).toEqual({ idempotencyKey: expect.stringMatching(UUID), invoiceDate: TODAY });
  });

  it("asks for the line and PIN once any address part is typed, and sends nothing", async () => {
    const bodies = issueHandler(created);
    const { user, dialog } = await openIssue();
    await user.type(within(dialog).getByLabelText("City"), "Pune");
    await user.click(within(dialog).getByRole("button", { name: "Issue invoice" }));
    expect(await within(dialog).findByText("Enter the address line 1.")).toBeInTheDocument();
    expect(within(dialog).getByText("PIN code is 6 digits.")).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
  });

  it("maps billing_address_required to plain words", async () => {
    issueHandler(() =>
      problem(422, "BUSINESS_RULE_VIOLATION", {
        fieldErrors: [{ path: "", code: "billing_address_required", message: "server text" }],
      }),
    );
    const { user, dialog } = await openIssue();
    await user.click(within(dialog).getByRole("button", { name: "Issue invoice" }));
    expect(
      await within(dialog).findByText(
        "Enter the billing address. A customer with a GST number needs one on the invoice.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("server text")).not.toBeInTheDocument();
  });

  it("maps seller_details_incomplete to the Settings instruction", async () => {
    issueHandler(() =>
      problem(422, "BUSINESS_RULE_VIOLATION", {
        fieldErrors: [{ path: "", code: "seller_details_incomplete", message: "x" }],
      }),
    );
    const { user, dialog } = await openIssue();
    await user.click(within(dialog).getByRole("button", { name: "Issue invoice" }));
    expect(
      await within(dialog).findByText(
        "Add the GST registration's address in Settings before issuing invoices.",
      ),
    ).toBeInTheDocument();
  });

  it("maps a 409 to the already-submitted copy", async () => {
    issueHandler(() => problem(409, "IDEMPOTENCY_CONFLICT"));
    const { user, dialog } = await openIssue();
    await user.click(within(dialog).getByRole("button", { name: "Issue invoice" }));
    expect(
      await within(dialog).findByText(
        "This was already submitted with different details. Close the dialog and try again.",
      ),
    ).toBeInTheDocument();
  });

  it("maps a 403 naming sensitive.customer_payments", async () => {
    issueHandler(() =>
      problem(403, "FORBIDDEN", { requiredPermission: "sensitive.customer_payments" }),
    );
    const { user, dialog } = await openIssue();
    await user.click(within(dialog).getByRole("button", { name: "Issue invoice" }));
    expect(
      await within(dialog).findByText("You need customer payments access to see this."),
    ).toBeInTheDocument();
  });

  it("reuses one idempotency key when the same body is retried after a failure", async () => {
    const bodies = issueHandler((attempt) =>
      attempt === 1 ? problem(500, "INTERNAL_ERROR") : created(),
    );
    const { user, dialog } = await openIssue();
    await user.click(within(dialog).getByRole("button", { name: "Issue invoice" }));
    await within(dialog).findByRole("alert");
    await user.click(within(dialog).getByRole("button", { name: "Issue invoice" }));
    await screen.findByRole("status");
    expect(bodies).toHaveLength(2);
    expect(bodies[0]?.idempotencyKey).toBe(bodies[1]?.idempotencyKey);
  });

  it("sends a new key when the body changes", async () => {
    const bodies = issueHandler((attempt) =>
      attempt === 1 ? problem(500, "INTERNAL_ERROR") : created(),
    );
    const { user, dialog } = await openIssue();
    await user.click(within(dialog).getByRole("button", { name: "Issue invoice" }));
    await within(dialog).findByRole("alert");
    await user.type(within(dialog).getByLabelText("Address line 1"), "12 MG Road");
    await user.type(within(dialog).getByLabelText("City"), "Pune");
    await user.type(within(dialog).getByLabelText("PIN code"), "411001");
    await user.click(within(dialog).getByRole("button", { name: "Issue invoice" }));
    await screen.findByRole("status");
    expect(bodies).toHaveLength(2);
    expect(bodies[0]?.idempotencyKey).not.toBe(bodies[1]?.idempotencyKey);
  });
});
