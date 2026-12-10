import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { receivedPayment, bookingPayments } from "@/test/payment-fixtures";
import { recordedRequests } from "@/test/msw/handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { PAYMENTS_LIST_URL, openFinanceBooking } from "../payment-test-helpers";

registerMswLifecycle();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TODAY = "2026-12-09";

/** Posts to the record route; every request body is kept, so tests can compare keys and payloads. */
function recordHandler(
  respond: (body: Record<string, unknown>, attempt: number) => Response,
  bodies: Record<string, unknown>[] = [],
) {
  let attempt = 0;
  server.use(
    http.post(PAYMENTS_LIST_URL, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      bodies.push(body);
      attempt += 1;
      return respond(body, attempt);
    }),
  );
  return bodies;
}

const created = () => HttpResponse.json(receivedPayment(), { status: 201 });

async function openRecord() {
  await openFinanceBooking();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Record payment" }));
  return { user, dialog: await screen.findByRole("dialog", { name: "Record payment" }) };
}

function postCount(): number {
  return recordedRequests.filter((r) => r.method === "POST" && r.url.endsWith("/payments")).length;
}

beforeEach(() => {
  // Only Date is faked, so "today" in IST is fixed for the default payment date.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-09T06:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("record payment: client-side validation", () => {
  it("asks for an amount, a method and never sends an empty entry", async () => {
    const { user, dialog } = await openRecord();
    await user.click(within(dialog).getByRole("button", { name: "Review entry" }));
    expect(within(dialog).getByText("Enter an amount.")).toBeInTheDocument();
    expect(within(dialog).getByText("Choose how the money was paid.")).toBeInTheDocument();
    expect(postCount()).toBe(0);
  });

  it("rejects text, zero and more decimals than paise", async () => {
    const { user, dialog } = await openRecord();
    const amount = within(dialog).getByLabelText("Amount (₹)");
    await user.type(amount, "abc");
    await user.click(within(dialog).getByRole("button", { name: "Review entry" }));
    expect(within(dialog).getByText(/Enter a plain amount/)).toBeInTheDocument();

    await user.clear(amount);
    await user.type(amount, "0");
    await user.click(within(dialog).getByRole("button", { name: "Review entry" }));
    expect(within(dialog).getByText("The amount must be more than zero.")).toBeInTheDocument();

    await user.clear(amount);
    await user.type(amount, "12.345");
    await user.click(within(dialog).getByRole("button", { name: "Review entry" }));
    expect(within(dialog).getByText("Use at most 2 decimal places.")).toBeInTheDocument();
    expect(postCount()).toBe(0);
  });

  it("refuses a payment date in the future", async () => {
    const { user, dialog } = await openRecord();
    await user.type(within(dialog).getByLabelText("Amount (₹)"), "100");
    await user.selectOptions(within(dialog).getByLabelText("Method"), "CASH");
    fireEvent.change(within(dialog).getByLabelText("Payment date"), {
      target: { value: "2026-12-10" },
    });
    await user.click(within(dialog).getByRole("button", { name: "Review entry" }));
    expect(
      within(dialog).getByText("The payment date cannot be in the future."),
    ).toBeInTheDocument();
    expect(postCount()).toBe(0);
  });

  it("defaults the payment date to today in IST", async () => {
    const { dialog } = await openRecord();
    expect(within(dialog).getByLabelText("Payment date")).toHaveValue(TODAY);
  });
});

describe("record payment: confirmation and payload", () => {
  it("summarises the entry before anything is sent", async () => {
    const { user, dialog } = await openRecord();
    await user.type(within(dialog).getByLabelText("Amount (₹)"), "20000");
    await user.selectOptions(within(dialog).getByLabelText("Method"), "UPI");
    await user.click(within(dialog).getByRole("button", { name: "Review entry" }));
    expect(
      within(dialog).getByText(
        "Record ₹20,000.00 received by UPI on 09 Dec 2026 against B-2026-0001?",
      ),
    ).toBeInTheDocument();
    expect(postCount()).toBe(0);
  });

  it("sends exactly the contract body: paise as a string, no totals, reference kept, empty note omitted", async () => {
    const bodies = recordHandler(created);
    const { user, dialog } = await openRecord();
    await user.type(within(dialog).getByLabelText("Amount (₹)"), "20,000.50");
    await user.selectOptions(within(dialog).getByLabelText("Method"), "UPI");
    await user.type(within(dialog).getByLabelText("Reference (optional)"), " UTR 4471 ");
    await user.click(within(dialog).getByRole("button", { name: "Review entry" }));
    await user.click(within(dialog).getByRole("button", { name: "Record payment" }));

    await waitFor(() => expect(bodies).toHaveLength(1));
    const body = bodies[0] ?? {};
    expect(body).toEqual({
      idempotencyKey: expect.stringMatching(UUID),
      amountPaise: "2000050",
      method: "UPI",
      status: "RECEIVED",
      paidOn: TODAY,
      reference: "UTR 4471",
    });
    expect(Object.keys(body)).not.toContain("note");
    expect(Object.keys(body)).not.toContain("outstandingPaise");
    expect(Object.keys(body)).not.toContain("totalPaise");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Record payment" })).not.toBeInTheDocument(),
    );
  });

  it("sends a pending entry as PENDING and says it is not yet counted", async () => {
    const bodies = recordHandler(created);
    const { user, dialog } = await openRecord();
    await user.type(within(dialog).getByLabelText("Amount (₹)"), "2000");
    await user.selectOptions(within(dialog).getByLabelText("Method"), "CHEQUE");
    await user.click(within(dialog).getByLabelText(/Pending \(e\.g\. cheque not cleared\)/));
    await user.click(within(dialog).getByRole("button", { name: "Review entry" }));
    expect(
      within(dialog).getByText(
        "Record ₹2,000.00 as pending by Cheque on 09 Dec 2026 against B-2026-0001?",
      ),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Record payment" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ status: "PENDING", amountPaise: "200000", method: "CHEQUE" });
  });

  it("Back returns to the entry with what was typed", async () => {
    const { user, dialog } = await openRecord();
    await user.type(within(dialog).getByLabelText("Amount (₹)"), "500");
    await user.selectOptions(within(dialog).getByLabelText("Method"), "CASH");
    await user.click(within(dialog).getByRole("button", { name: "Review entry" }));
    await user.click(within(dialog).getByRole("button", { name: "Back" }));
    expect(within(dialog).getByLabelText("Amount (₹)")).toHaveValue("500");
    expect(within(dialog).getByLabelText("Method")).toHaveValue("CASH");
  });
});

describe("record payment: idempotency key", () => {
  it("reuses the same key when a network error is retried with the same entry", async () => {
    const bodies = recordHandler((_body, attempt) =>
      attempt === 1 ? HttpResponse.error() : created(),
    );
    const { user, dialog } = await openRecord();
    await user.type(within(dialog).getByLabelText("Amount (₹)"), "20000");
    await user.selectOptions(within(dialog).getByLabelText("Method"), "UPI");
    await user.click(within(dialog).getByRole("button", { name: "Review entry" }));
    await user.click(within(dialog).getByRole("button", { name: "Record payment" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Cannot reach the server. Check your connection and try again.",
    );
    await user.click(within(dialog).getByRole("button", { name: "Record payment" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[0]?.idempotencyKey).toMatch(UUID);
    expect(bodies[1]?.idempotencyKey).toBe(bodies[0]?.idempotencyKey);
    expect(bodies[1]).toEqual(bodies[0]);
  });

  it("uses a new key when the entry is corrected after a failed attempt", async () => {
    const bodies = recordHandler((body, attempt) =>
      attempt === 1 ? HttpResponse.error() : created(),
    );
    const { user, dialog } = await openRecord();
    await user.type(within(dialog).getByLabelText("Amount (₹)"), "20000");
    await user.selectOptions(within(dialog).getByLabelText("Method"), "UPI");
    await user.click(within(dialog).getByRole("button", { name: "Review entry" }));
    await user.click(within(dialog).getByRole("button", { name: "Record payment" }));
    await within(dialog).findByRole("alert");
    await user.click(within(dialog).getByRole("button", { name: "Back" }));
    await user.clear(within(dialog).getByLabelText("Amount (₹)"));
    await user.type(within(dialog).getByLabelText("Amount (₹)"), "25000");
    await user.click(within(dialog).getByRole("button", { name: "Review entry" }));
    await user.click(within(dialog).getByRole("button", { name: "Record payment" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]?.amountPaise).toBe("2500000");
    expect(bodies[1]?.idempotencyKey).not.toBe(bodies[0]?.idempotencyKey);
  });

  it("a new dialog gets a new key", async () => {
    const bodies = recordHandler((_body, attempt) =>
      attempt === 1 ? HttpResponse.error() : created(),
    );
    const { user, dialog } = await openRecord();
    await user.type(within(dialog).getByLabelText("Amount (₹)"), "20000");
    await user.selectOptions(within(dialog).getByLabelText("Method"), "UPI");
    await user.click(within(dialog).getByRole("button", { name: "Review entry" }));
    await user.click(within(dialog).getByRole("button", { name: "Record payment" }));
    await within(dialog).findByRole("alert");
    await user.click(within(dialog).getByRole("button", { name: "Close dialog" }));
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    const second = await screen.findByRole("dialog", { name: "Record payment" });
    await user.type(within(second).getByLabelText("Amount (₹)"), "20000");
    await user.selectOptions(within(second).getByLabelText("Method"), "UPI");
    await user.click(within(second).getByRole("button", { name: "Review entry" }));
    await user.click(within(second).getByRole("button", { name: "Record payment" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]?.idempotencyKey).toMatch(UUID);
    expect(bodies[1]?.idempotencyKey).not.toBe(bodies[0]?.idempotencyKey);
  });
});

describe("record payment: server refusals", () => {
  it("shows the exceeds_outstanding rule in plain words and keeps the entry", async () => {
    recordHandler(() =>
      problem(422, "BUSINESS_RULE_VIOLATION", {
        fieldErrors: [{ path: "", code: "exceeds_outstanding", message: "server text" }],
      }),
    );
    const { user, dialog } = await openRecord();
    await user.type(within(dialog).getByLabelText("Amount (₹)"), "99999");
    await user.selectOptions(within(dialog).getByLabelText("Method"), "UPI");
    await user.click(within(dialog).getByRole("button", { name: "Review entry" }));
    await user.click(within(dialog).getByRole("button", { name: "Record payment" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This amount is more than the balance still due on the booking, counting pending entries. Check the amount.",
    );
    expect(within(dialog).queryByText("server text")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Record payment" })).toBeEnabled();
  });

  it("shows the booking_cancelled rule in plain words", async () => {
    recordHandler(() =>
      problem(422, "BUSINESS_RULE_VIOLATION", {
        fieldErrors: [{ path: "", code: "booking_cancelled", message: "x" }],
      }),
    );
    const { user, dialog } = await openRecord();
    await user.type(within(dialog).getByLabelText("Amount (₹)"), "100");
    await user.selectOptions(within(dialog).getByLabelText("Method"), "CASH");
    await user.click(within(dialog).getByRole("button", { name: "Review entry" }));
    await user.click(within(dialog).getByRole("button", { name: "Record payment" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This booking is cancelled, so no new payment can be recorded.",
    );
  });
});

describe("record payment: cancelled booking", () => {
  it("is not offered for a cancelled booking, even when the server says canRecord", async () => {
    await openFinanceBooking(bookingPayments({ bookingStatus: "CANCELLED" }));
    expect(screen.queryByRole("button", { name: "Record payment" })).not.toBeInTheDocument();
  });
});
