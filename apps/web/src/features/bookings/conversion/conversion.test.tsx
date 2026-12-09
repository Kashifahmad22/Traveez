import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { BOOKING_ONE, bookingDetail } from "@/test/booking-fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { quotationDetail, QUOTATION_ONE, salesVersion } from "@/test/quotation-fixtures";
import {
  ALL_QUOTATION_KEYS,
  openQuotation,
  serveQuotation,
  serveUserKeys,
} from "@/features/quotations/quotation-test-helpers";
import { BOOKINGS_URL, serveBooking } from "../booking-test-helpers";

registerMswLifecycle();

const SHARING = {
  versionNo: 1,
  validUntil: "2027-01-31",
  expired: false,
  pdf: null,
  canShare: true,
};

const CONVERTIBLE = quotationDetail({
  sharing: SHARING,
  conversion: { canConvert: true, booking: null },
});

function serveConvertible(detail = CONVERTIBLE) {
  serveQuotation(detail, [], { versions: { 1: salesVersion() } });
}

async function openDialog() {
  const user = userEvent.setup();
  await openQuotation();
  await user.click(screen.getByRole("button", { name: "Record acceptance and create booking" }));
  return { user, dialog: await screen.findByRole("dialog") };
}

async function fillAcceptance(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
  fireEvent.change(within(dialog).getByLabelText("Accepted at (IST)"), {
    target: { value: "2026-12-08T10:00" },
  });
  await user.selectOptions(
    within(dialog).getByLabelText("How did the customer accept?"),
    "WHATSAPP",
  );
  await user.click(within(dialog).getByRole("checkbox", { name: /has confirmed they accept/ }));
  await user.click(
    within(dialog).getByRole("button", { name: "Record acceptance and create booking" }),
  );
}

describe("quotation page: booking panel", () => {
  it("offers no conversion when the API says it cannot convert", async () => {
    serveQuotation(
      quotationDetail({ sharing: SHARING, conversion: { canConvert: false, booking: null } }),
      [],
      {
        versions: { 1: salesVersion() },
      },
    );
    await openQuotation();
    expect(
      screen.queryByRole("button", { name: "Record acceptance and create booking" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Booking" })).not.toBeInTheDocument();
  });

  it("offers the acceptance button for the latest approved version", async () => {
    serveConvertible();
    await openQuotation();
    expect(
      screen.getByRole("button", { name: "Record acceptance and create booking" }),
    ).toBeEnabled();
  });

  it("links to the booking once the quotation is converted", async () => {
    serveQuotation(
      quotationDetail({
        sharing: SHARING,
        conversion: {
          canConvert: false,
          booking: { id: BOOKING_ONE, number: "B-2026-0001", status: "CONFIRMED", versionNo: 1 },
        },
      }),
      [],
      { versions: { 1: salesVersion() } },
    );
    await openQuotation();
    expect(screen.getByText(/Converted to booking B-2026-0001/)).toBeInTheDocument();
    expect(screen.getByText("Confirmed")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open booking" })).toHaveAttribute(
      "href",
      `/trips/bookings/${BOOKING_ONE}`,
    );
    expect(
      screen.queryByRole("button", { name: "Record acceptance and create booking" }),
    ).not.toBeInTheDocument();
  });

  it("hides the acceptance button without bookings.create", async () => {
    serveUserKeys(ALL_QUOTATION_KEYS.filter((key) => key !== "bookings.create"));
    serveConvertible();
    await openQuotation();
    expect(
      screen.queryByRole("button", { name: "Record acceptance and create booking" }),
    ).not.toBeInTheDocument();
  });
});

describe("acceptance dialog", () => {
  it("states the quotation, version and the version's grand total", async () => {
    serveConvertible();
    const { dialog } = await openDialog();
    expect(within(dialog).getByText(/quotation Q-2026-0001, version 1/)).toBeInTheDocument();
    expect(within(dialog).getByText("₹12,000.00")).toBeInTheDocument();
    expect(within(dialog).getByText(/Sharing on WhatsApp is not acceptance/)).toBeInTheDocument();
  });

  it("keeps submit disabled until the customer-confirmation box is ticked", async () => {
    serveConvertible();
    const { user, dialog } = await openDialog();
    const submit = within(dialog).getByRole("button", {
      name: "Record acceptance and create booking",
    });
    expect(submit).toBeDisabled();
    await user.click(within(dialog).getByRole("checkbox", { name: /has confirmed they accept/ }));
    expect(submit).toBeEnabled();
  });

  it("sends exactly the conversion request and opens the booking on 201", async () => {
    serveConvertible();
    let body: unknown;
    server.use(
      http.post(BOOKINGS_URL, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(bookingDetail(), { status: 201 });
      }),
    );
    serveBooking();
    const { user, dialog } = await openDialog();
    await fillAcceptance(user, dialog);

    expect(
      await screen.findByRole("heading", { level: 1, name: "Booking B-2026-0001" }),
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe(`/trips/bookings/${BOOKING_ONE}`);
    expect(body).toEqual({
      quotationId: QUOTATION_ONE,
      versionNo: 1,
      acceptance: {
        customerConfirmed: true,
        acceptedAt: "2026-12-08T04:30:00.000Z",
        channel: "WHATSAPP",
      },
    });
    expect((body as { acceptance: object }).acceptance).not.toHaveProperty("note");
  });

  it.each([
    ["already_converted", /already been turned into a booking/],
    ["quotation_has_booking", /already has an active booking/],
    ["acceptance_in_future", /cannot be in the future/],
    ["not_latest_approved", /newer approved version/],
  ])("shows the plain-words message for 422 %s", async (code, expected) => {
    serveConvertible();
    server.use(
      http.post(BOOKINGS_URL, () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code, message: "server text" }],
        }),
      ),
    );
    const { user, dialog } = await openDialog();
    await fillAcceptance(user, dialog);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(expected);
    expect(within(dialog).queryByText("server text")).not.toBeInTheDocument();
  });
});
