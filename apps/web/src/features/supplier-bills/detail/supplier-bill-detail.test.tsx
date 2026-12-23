import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse, type HttpHandler } from "msw";
import { describe, expect, it } from "vitest";
import { permissionKey, type CurrentUser, type SupplierBillDetail } from "@ghar/contracts";
import { todayInIst } from "@/features/payments/dates";
import { BOOKING_ONE } from "@/test/booking-fixtures";
import { makeGrantedUser } from "@/test/fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { BILL_URL } from "@/test/msw/supplier-bill-handlers";
import { renderApp } from "@/test/render-app";
import {
  BILL_INR,
  BILL_THB,
  PAYMENT_ONE,
  reversedPayment,
  supplierBillDetail,
  supplierPayment,
} from "@/test/supplier-bill-fixtures";
import { SUPPLIER_PAYMENTS_ACCESS_MESSAGE } from "../messages";

registerMswLifecycle();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PAYMENTS_URL = (billId: string) => `${BILL_URL(billId)}/payments`;
const REVERSE_URL = (paymentId: string) => `/api/v1/supplier-payments/${paymentId}/reverse`;

/** Serves one bill for GET; extra handlers (writes) go first. */
function serveDetail(detail: SupplierBillDetail, handlers: HttpHandler[] = []) {
  server.use(
    ...handlers,
    http.get(BILL_URL(detail.id), () => HttpResponse.json(detail)),
  );
}

async function openDetail(detail: SupplierBillDetail) {
  serveDetail(detail);
  renderApp(`/finance/supplier-bills/${detail.id}`);
  return screen.findByRole("heading", { level: 1, name: `Bill ${detail.billNo}` });
}

/** A staff user with finance keys and the sensitive key, so the page is visible to them. */
function serveStaff(keys: string[]) {
  server.use(
    http.get("/api/v1/me", () =>
      HttpResponse.json(
        makeGrantedUser(keys, {
          sensitive: ["sensitive.supplier_payments"] as CurrentUser["sensitive"],
        }),
      ),
    ),
  );
}

const FINANCE_VIEW = permissionKey("finance", "view");
const FINANCE_APPROVE = permissionKey("finance", "approve");

describe("supplier bill detail: facts", () => {
  it("shows the bill's facts exactly as the server returned them", async () => {
    await openDetail(supplierBillDetail());
    expect(screen.getByText("Sea View Resort", { exact: false })).toBeInTheDocument();
    expect(screen.getByText("₹45,000.00")).toBeInTheDocument();
    expect(screen.getByText("₹2,250.00")).toBeInTheDocument();
    expect(screen.getByText("Yes")).toBeInTheDocument();
    expect(screen.getAllByText("₹10,000.00").length).toBeGreaterThan(0);
    expect(screen.getByText("₹35,000.00")).toBeInTheDocument();
    expect(screen.getByText("Line 1: Hotel stay, Goa beach resort")).toBeInTheDocument();
    expect(screen.getByText("Advance for the Goa stay.")).toBeInTheDocument();
    expect(screen.getByText("Partly paid")).toBeInTheDocument();
    expect(screen.getByText("Overdue")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "B-2026-0001" })).toHaveAttribute(
      "href",
      `/trips/bookings/${BOOKING_ONE}`,
    );
  });

  it("groups money in en-IN form from the server string, without computing", async () => {
    await openDetail(
      supplierBillDetail({
        amountMinor: "123456789",
        outstandingMinor: "123456789",
        settledMinor: "0",
        status: "UNPAID",
        payments: [],
      }),
    );
    expect(screen.getAllByText("₹12,34,567.89").length).toBeGreaterThan(0);
  });

  it("shows the cancellation reason for a cancelled bill, and no payment actions", async () => {
    await openDetail(
      supplierBillDetail({
        status: "CANCELLED",
        cancellationReason: "Entered against the wrong supplier",
        settledMinor: "0",
        outstandingMinor: "0",
        allowedActions: [],
        payments: [],
      }),
    );
    expect(screen.getByText("Entered against the wrong supplier")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Record payment" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel bill" })).not.toBeInTheDocument();
  });

  it("hides the GST and ITC facts on a foreign bill", async () => {
    await openDetail(
      supplierBillDetail({
        id: BILL_THB,
        billNo: "BKK-7781",
        currency: "THB",
        amountMinor: "125050",
        gstMinor: null,
        itcEligible: false,
        payments: [],
      }),
    );
    expect(screen.queryByText("GST included")).not.toBeInTheDocument();
    expect(screen.queryByText("ITC claimable")).not.toBeInTheDocument();
    expect(screen.getByText("1,250.50 THB")).toBeInTheDocument();
  });
});

describe("supplier bill detail: allowed actions", () => {
  it("shows both actions when the server allows pay and cancel", async () => {
    await openDetail(supplierBillDetail());
    expect(screen.getByRole("button", { name: "Record payment" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel bill" })).toBeInTheDocument();
  });

  it("shows only Cancel bill when the server allows cancel alone", async () => {
    await openDetail(supplierBillDetail({ allowedActions: ["cancel"] }));
    expect(screen.queryByRole("button", { name: "Record payment" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel bill" })).toBeInTheDocument();
  });

  it("shows no action buttons when the server allows none", async () => {
    await openDetail(supplierBillDetail({ allowedActions: [] }));
    expect(screen.queryByRole("button", { name: "Record payment" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel bill" })).not.toBeInTheDocument();
  });

  it("offers Reverse only on a payment with canReverse", async () => {
    await openDetail(
      supplierBillDetail({
        payments: [supplierPayment(), reversedPayment()],
      }),
    );
    const table = screen.getByRole("table", { name: "Payments" });
    expect(within(table).getAllByRole("button", { name: "Reverse" })).toHaveLength(1);
    expect(
      within(table).getByText(/Reversed .* by Ravi Kumar: Keyed against the wrong bill/),
    ).toBeInTheDocument();
  });
});

describe("supplier bill detail: record payment", () => {
  it("INR bill: sends amount and TDS in paise with a fresh key, and no INR-paid figure", async () => {
    const bodies: Record<string, unknown>[] = [];
    serveDetail(supplierBillDetail(), [
      http.post(PAYMENTS_URL(BILL_INR), async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(supplierBillDetail(), { status: 201 });
      }),
    ]);
    const user = userEvent.setup();
    renderApp(`/finance/supplier-bills/${BILL_INR}`);
    await screen.findByRole("heading", { level: 1, name: "Bill SV/2026/114" });
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    const dialog = await screen.findByRole("dialog", { name: "Record payment" });

    expect(within(dialog).queryByLabelText("INR paid")).not.toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Amount"), "350.00");
    await user.type(within(dialog).getByLabelText("TDS deducted"), "50.00");
    await user.selectOptions(within(dialog).getByLabelText("Method"), "BANK_TRANSFER");
    await user.type(within(dialog).getByLabelText("Reference"), "UTR777");
    await user.click(within(dialog).getByRole("button", { name: "Record payment" }));

    await waitFor(() => expect(bodies).toHaveLength(1));
    const body = bodies[0] ?? {};
    expect(body).toEqual({
      idempotencyKey: expect.stringMatching(UUID),
      amountMinor: "35000",
      tdsMinor: "5000",
      paidOn: todayInIst(),
      method: "BANK_TRANSFER",
      reference: "UTR777",
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Payment recorded.");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("THB bill: sends the amount in minor units and the INR paid, with no TDS field at all", async () => {
    const bodies: Record<string, unknown>[] = [];
    const thb = supplierBillDetail({
      id: BILL_THB,
      billNo: "BKK-7781",
      currency: "THB",
      amountMinor: "125050",
      gstMinor: null,
      itcEligible: false,
      settledMinor: "0",
      outstandingMinor: "125050",
      status: "UNPAID",
      overdue: false,
      payments: [],
    });
    serveDetail(thb, [
      http.post(PAYMENTS_URL(BILL_THB), async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(thb, { status: 201 });
      }),
    ]);
    const user = userEvent.setup();
    renderApp(`/finance/supplier-bills/${BILL_THB}`);
    await screen.findByRole("heading", { level: 1, name: "Bill BKK-7781" });
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    const dialog = await screen.findByRole("dialog", { name: "Record payment" });

    expect(within(dialog).queryByLabelText("TDS deducted")).not.toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Amount"), "1,250.50");
    await user.type(within(dialog).getByLabelText("INR paid"), "3,400.00");
    await user.selectOptions(within(dialog).getByLabelText("Method"), "CASH");
    await user.type(within(dialog).getByLabelText("Reference"), "R-100");
    await user.click(within(dialog).getByRole("button", { name: "Record payment" }));

    await waitFor(() => expect(bodies).toHaveLength(1));
    const body = bodies[0] ?? {};
    expect(body).toEqual({
      idempotencyKey: expect.stringMatching(UUID),
      amountMinor: "125050",
      inrPaise: "340000",
      paidOn: todayInIst(),
      method: "CASH",
      reference: "R-100",
    });
    expect(Object.keys(body)).not.toContain("tdsMinor");
  });

  it("reuses the same idempotency key when the same submission is retried after a failure", async () => {
    const bodies: Record<string, unknown>[] = [];
    let attempt = 0;
    serveDetail(supplierBillDetail(), [
      http.post(PAYMENTS_URL(BILL_INR), async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        attempt += 1;
        if (attempt === 1) return problem(500, "INTERNAL");
        return HttpResponse.json(supplierBillDetail(), { status: 201 });
      }),
    ]);
    const user = userEvent.setup();
    renderApp(`/finance/supplier-bills/${BILL_INR}`);
    await screen.findByRole("heading", { level: 1, name: "Bill SV/2026/114" });
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    const dialog = await screen.findByRole("dialog", { name: "Record payment" });
    await user.type(within(dialog).getByLabelText("Amount"), "100");
    await user.selectOptions(within(dialog).getByLabelText("Method"), "UPI");
    await user.type(within(dialog).getByLabelText("Reference"), "U-1");
    await user.click(within(dialog).getByRole("button", { name: "Record payment" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Something went wrong.");

    await user.click(within(dialog).getByRole("button", { name: "Record payment" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]?.idempotencyKey).toBe(bodies[0]?.idempotencyKey);
    expect(await screen.findByRole("status")).toHaveTextContent("Payment recorded.");
  });

  it("maps a reused key with other details (409) to the payment conflict copy", async () => {
    serveDetail(supplierBillDetail(), [
      http.post(PAYMENTS_URL(BILL_INR), () => problem(409, "IDEMPOTENCY_CONFLICT")),
    ]);
    const user = userEvent.setup();
    renderApp(`/finance/supplier-bills/${BILL_INR}`);
    await screen.findByRole("heading", { level: 1, name: "Bill SV/2026/114" });
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    const dialog = await screen.findByRole("dialog", { name: "Record payment" });
    await user.type(within(dialog).getByLabelText("Amount"), "100");
    await user.selectOptions(within(dialog).getByLabelText("Method"), "UPI");
    await user.type(within(dialog).getByLabelText("Reference"), "U-2");
    await user.click(within(dialog).getByRole("button", { name: "Record payment" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This payment was already recorded with different details. Close the dialog and try again.",
    );
  });

  it("maps exceeds_outstanding to plain words and keeps the entry", async () => {
    serveDetail(supplierBillDetail(), [
      http.post(PAYMENTS_URL(BILL_INR), () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "exceeds_outstanding", message: "server text" }],
        }),
      ),
    ]);
    const user = userEvent.setup();
    renderApp(`/finance/supplier-bills/${BILL_INR}`);
    await screen.findByRole("heading", { level: 1, name: "Bill SV/2026/114" });
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    const dialog = await screen.findByRole("dialog", { name: "Record payment" });
    await user.type(within(dialog).getByLabelText("Amount"), "99999");
    await user.selectOptions(within(dialog).getByLabelText("Method"), "UPI");
    await user.type(within(dialog).getByLabelText("Reference"), "U-3");
    await user.click(within(dialog).getByRole("button", { name: "Record payment" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This amount is more than the balance still due on the bill. Check the amount.",
    );
    expect(within(dialog).queryByText("server text")).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText("Amount")).toHaveValue("99999");
  });

  it("sends nothing and shows field errors when the amount or the reference is missing", async () => {
    const bodies: unknown[] = [];
    serveDetail(supplierBillDetail(), [
      http.post(PAYMENTS_URL(BILL_INR), async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(supplierBillDetail());
      }),
    ]);
    const user = userEvent.setup();
    renderApp(`/finance/supplier-bills/${BILL_INR}`);
    await screen.findByRole("heading", { level: 1, name: "Bill SV/2026/114" });
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    const dialog = await screen.findByRole("dialog", { name: "Record payment" });
    await user.selectOptions(within(dialog).getByLabelText("Method"), "UPI");
    await user.click(within(dialog).getByRole("button", { name: "Record payment" }));
    expect(await within(dialog).findByText("Enter an amount.")).toBeInTheDocument();
    expect(within(dialog).getByText(/Enter a reference/)).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
  });
});

describe("supplier bill detail: cancel and reverse", () => {
  it("cancels with a required reason: a short one is refused locally, then the reason is sent trimmed", async () => {
    const bodies: unknown[] = [];
    serveDetail(supplierBillDetail(), [
      http.post(`${BILL_URL(BILL_INR)}/cancel`, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(
          supplierBillDetail({
            status: "CANCELLED",
            cancellationReason: "Entered against the wrong supplier",
            allowedActions: [],
            settledMinor: "0",
            outstandingMinor: "0",
          }),
        );
      }),
    ]);
    const user = userEvent.setup();
    renderApp(`/finance/supplier-bills/${BILL_INR}`);
    await screen.findByRole("heading", { level: 1, name: "Bill SV/2026/114" });
    await user.click(screen.getByRole("button", { name: "Cancel bill" }));
    const dialog = await screen.findByRole("dialog", { name: "Cancel bill" });
    await user.type(within(dialog).getByLabelText("Reason"), "abc");
    await user.click(within(dialog).getByRole("button", { name: "Cancel bill" }));
    expect(
      await within(dialog).findByText("Give a reason of at least 5 characters."),
    ).toBeInTheDocument();
    expect(bodies).toHaveLength(0);

    await user.clear(within(dialog).getByLabelText("Reason"));
    await user.type(
      within(dialog).getByLabelText("Reason"),
      "  Entered against the wrong supplier  ",
    );
    await user.click(within(dialog).getByRole("button", { name: "Cancel bill" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({ reason: "Entered against the wrong supplier" });
    expect(await screen.findByRole("status")).toHaveTextContent("Bill cancelled.");
  });

  it("maps bill_has_payments on cancel to plain words", async () => {
    serveDetail(supplierBillDetail(), [
      http.post(`${BILL_URL(BILL_INR)}/cancel`, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "bill_has_payments", message: "x" }],
        }),
      ),
    ]);
    const user = userEvent.setup();
    renderApp(`/finance/supplier-bills/${BILL_INR}`);
    await screen.findByRole("heading", { level: 1, name: "Bill SV/2026/114" });
    await user.click(screen.getByRole("button", { name: "Cancel bill" }));
    const dialog = await screen.findByRole("dialog", { name: "Cancel bill" });
    await user.type(within(dialog).getByLabelText("Reason"), "Wrong bill entered");
    await user.click(within(dialog).getByRole("button", { name: "Cancel bill" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This bill has payments recorded, so it cannot be cancelled.",
    );
  });

  it("reverses a payment with a reason, then shows the reversal", async () => {
    const bodies: unknown[] = [];
    const reversed = supplierBillDetail({
      payments: [supplierPayment({ canReverse: false, reversal: reversedPayment().reversal })],
    });
    // The server's state after the reversal: the refetch that follows the write reads this.
    let current = supplierBillDetail();
    serveDetail(current, [
      http.get(BILL_URL(BILL_INR), () => HttpResponse.json(current)),
      http.post(REVERSE_URL(PAYMENT_ONE), async ({ request }) => {
        bodies.push(await request.json());
        current = reversed;
        return HttpResponse.json(reversed);
      }),
    ]);
    const user = userEvent.setup();
    renderApp(`/finance/supplier-bills/${BILL_INR}`);
    await screen.findByRole("heading", { level: 1, name: "Bill SV/2026/114" });
    const table = screen.getByRole("table", { name: "Payments" });
    await user.click(within(table).getByRole("button", { name: "Reverse" }));
    const dialog = await screen.findByRole("dialog", { name: "Reverse payment" });
    await user.type(within(dialog).getByLabelText("Reason"), "Keyed against the wrong bill");
    await user.click(within(dialog).getByRole("button", { name: "Reverse payment" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({ reason: "Keyed against the wrong bill" });
    expect(await screen.findByRole("status")).toHaveTextContent("Payment reversed.");
    await waitFor(() =>
      expect(within(table).queryByRole("button", { name: "Reverse" })).not.toBeInTheDocument(),
    );
  });

  it("maps already_reversed on reverse to plain words", async () => {
    serveDetail(supplierBillDetail(), [
      http.post(REVERSE_URL(PAYMENT_ONE), () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "already_reversed", message: "x" }],
        }),
      ),
    ]);
    const user = userEvent.setup();
    renderApp(`/finance/supplier-bills/${BILL_INR}`);
    await screen.findByRole("heading", { level: 1, name: "Bill SV/2026/114" });
    await user.click(
      within(screen.getByRole("table", { name: "Payments" })).getByRole("button", {
        name: "Reverse",
      }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Reverse payment" });
    await user.type(within(dialog).getByLabelText("Reason"), "Keyed twice");
    await user.click(within(dialog).getByRole("button", { name: "Reverse payment" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This payment has already been reversed.",
    );
  });
});

describe("supplier bill detail: read errors", () => {
  it("shows the not-found copy for a missing or out-of-scope bill", async () => {
    server.use(http.get(BILL_URL(BILL_INR), () => problem(404, "NOT_FOUND")));
    renderApp(`/finance/supplier-bills/${BILL_INR}`);
    expect(await screen.findByText("Bill not found or not available to you.")).toBeInTheDocument();
  });

  it("shows the supplier payments copy when the sensitive key is refused", async () => {
    server.use(
      http.get(BILL_URL(BILL_INR), () =>
        problem(403, "FORBIDDEN", { requiredPermission: "sensitive.supplier_payments" }),
      ),
    );
    renderApp(`/finance/supplier-bills/${BILL_INR}`);
    expect(await screen.findByText(SUPPLIER_PAYMENTS_ACCESS_MESSAGE)).toBeInTheDocument();
  });

  it("shows Record payment only when the server lists pay, even for a staff user with finance.view and approve", async () => {
    serveStaff([FINANCE_VIEW, FINANCE_APPROVE]);
    serveDetail(supplierBillDetail({ allowedActions: ["cancel"] }));
    renderApp(`/finance/supplier-bills/${BILL_INR}`);
    await screen.findByRole("heading", { level: 1, name: "Bill SV/2026/114" });
    expect(screen.queryByRole("button", { name: "Record payment" })).not.toBeInTheDocument();
  });
});
