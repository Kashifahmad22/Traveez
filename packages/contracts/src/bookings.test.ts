import { describe, expect, it } from "vitest";
import {
  BOOKING_ROUTES,
  BOOKING_STATUSES,
  BOOKING_TRANSITIONS,
  bookingNumberSchema,
  canTransitionBooking,
  changeBookingStatusRequestSchema,
  createBookingRequestSchema,
  updateBookingRequestSchema,
} from "./bookings.js";
import { QUOTATION_SALES_FORBIDDEN_KEY } from "./quotations.js";

const QID = "0190a000-0000-7000-8000-000000000001";

const acceptance = {
  customerConfirmed: true,
  acceptedAt: "2026-12-09T10:00:00.000Z",
  channel: "WHATSAPP",
};

describe("booking lifecycle (BOOK-001, D-078)", () => {
  it("moves forward one step at a time and can be cancelled until it is completed", () => {
    expect(BOOKING_TRANSITIONS).toEqual({
      PENDING_CONFIRMATION: ["CONFIRMED", "CANCELLED"],
      CONFIRMED: ["IN_PROGRESS", "CANCELLED"],
      IN_PROGRESS: ["COMPLETED", "CANCELLED"],
      COMPLETED: [],
      CANCELLED: [],
    });
  });

  it("refuses skipping, going back and leaving a final state", () => {
    expect(canTransitionBooking("PENDING_CONFIRMATION", "IN_PROGRESS")).toBe(false);
    expect(canTransitionBooking("CONFIRMED", "PENDING_CONFIRMATION")).toBe(false);
    expect(canTransitionBooking("COMPLETED", "CANCELLED")).toBe(false);
    expect(canTransitionBooking("CANCELLED", "CONFIRMED")).toBe(false);
    expect(canTransitionBooking("CONFIRMED", "CONFIRMED")).toBe(false);
    for (const s of BOOKING_STATUSES)
      expect(canTransitionBooking(s, "PENDING_CONFIRMATION")).toBe(false);
  });

  it("numbers bookings B-<year>-<seq>", () => {
    expect(bookingNumberSchema.safeParse("B-2026-0001").success).toBe(true);
    expect(bookingNumberSchema.safeParse("Q-2026-0001").success).toBe(false);
    expect(bookingNumberSchema.safeParse("B-2026-1").success).toBe(false);
  });
});

describe("conversion request", () => {
  it("needs the employee's explicit confirmation that the customer accepted", () => {
    expect(
      createBookingRequestSchema.safeParse({ quotationId: QID, versionNo: 1, acceptance }).success,
    ).toBe(true);
    expect(
      createBookingRequestSchema.safeParse({
        quotationId: QID,
        versionNo: 1,
        acceptance: { ...acceptance, customerConfirmed: false },
      }).success,
    ).toBe(false);
    const noConfirm: Record<string, unknown> = { ...acceptance };
    delete noConfirm.customerConfirmed;
    expect(
      createBookingRequestSchema.safeParse({
        quotationId: QID,
        versionNo: 1,
        acceptance: noConfirm,
      }).success,
    ).toBe(false);
  });

  it("takes no price, total, date or traveller fields from the client", () => {
    for (const extra of [
      { totalPaise: "100" },
      { travelStart: "2027-01-01" },
      { adults: 2 },
      { status: "CONFIRMED" },
    ]) {
      expect(
        createBookingRequestSchema.safeParse({
          quotationId: QID,
          versionNo: 1,
          acceptance,
          ...extra,
        }).success,
      ).toBe(false);
    }
  });

  it("knows only the listed acceptance channels and bounds the note", () => {
    const bad = { ...acceptance, channel: "SMS_DELIVERED" };
    expect(
      createBookingRequestSchema.safeParse({ quotationId: QID, versionNo: 1, acceptance: bad })
        .success,
    ).toBe(false);
    const longNote = { ...acceptance, note: "x".repeat(1001) };
    expect(
      createBookingRequestSchema.safeParse({ quotationId: QID, versionNo: 1, acceptance: longNote })
        .success,
    ).toBe(false);
  });
});

describe("booking updates", () => {
  it("cancelling needs a reason; other moves take none", () => {
    expect(
      changeBookingStatusRequestSchema.safeParse({ expectedVersion: 1, to: "CANCELLED" }).success,
    ).toBe(false);
    expect(
      changeBookingStatusRequestSchema.safeParse({
        expectedVersion: 1,
        to: "CANCELLED",
        reason: "Customer postponed the trip",
      }).success,
    ).toBe(true);
    expect(
      changeBookingStatusRequestSchema.safeParse({ expectedVersion: 1, to: "CONFIRMED" }).success,
    ).toBe(true);
    expect(
      changeBookingStatusRequestSchema.safeParse({
        expectedVersion: 1,
        to: "CONFIRMED",
        reason: "Not a cancellation",
      }).success,
    ).toBe(false);
  });

  it("edits only the operational fields, at least one of them", () => {
    expect(updateBookingRequestSchema.safeParse({ expectedVersion: 1 }).success).toBe(false);
    expect(
      updateBookingRequestSchema.safeParse({
        expectedVersion: 1,
        operationalNotes: "Late check-in",
      }).success,
    ).toBe(true);
    expect(
      updateBookingRequestSchema.safeParse({ expectedVersion: 1, arrivalDetails: null }).success,
    ).toBe(true);
    for (const extra of [
      { totalPaise: "1" },
      { status: "CONFIRMED" },
      { travelEnd: "2027-01-01" },
    ]) {
      expect(updateBookingRequestSchema.safeParse({ expectedVersion: 1, ...extra }).success).toBe(
        false,
      );
    }
  });
});

describe("routes", () => {
  it("guards every booking route with one bookings key", () => {
    expect(BOOKING_ROUTES).toEqual([
      { method: "GET", path: "/bookings", permission: "bookings.view" },
      { method: "POST", path: "/bookings", permission: "bookings.create" },
      { method: "GET", path: "/bookings/:id", permission: "bookings.view" },
      { method: "PATCH", path: "/bookings/:id", permission: "bookings.edit" },
      { method: "POST", path: "/bookings/:id/status", permission: "bookings.edit" },
    ]);
  });

  it("booking field names never look like cost-side keys", () => {
    for (const k of [
      "acceptance",
      "accepted",
      "arrivalDetails",
      "departureDetails",
      "operationalNotes",
      "cancellationReason",
      "totalPaise",
      "travellers",
      "history",
      "allowedTransitions",
    ]) {
      expect(QUOTATION_SALES_FORBIDDEN_KEY.test(k)).toBe(false);
    }
  });
});

describe("quotation conversion summary", () => {
  it("names the booking by number and status only", async () => {
    const { quotationConversionSchema } = await import("./quotations.js");
    const booking = {
      id: QID,
      number: "B-2026-0001",
      status: "PENDING_CONFIRMATION",
      versionNo: 2,
    };
    expect(quotationConversionSchema.safeParse({ canConvert: false, booking }).success).toBe(true);
    expect(
      quotationConversionSchema.safeParse({
        canConvert: false,
        booking: { ...booking, totalPaise: "1" },
      }).success,
    ).toBe(false);
  });
});

describe("booking audiences (D-078 review: commercial fields are deny-by-default)", () => {
  it("only the COMMERCIAL audience carries the total, the pricing and the payment terms", async () => {
    const m = await import("./bookings.js");
    expect(m.BOOKING_AUDIENCES).toEqual(["COMMERCIAL", "OPERATIONAL"]);
    const opShape = m.bookingOperationalDetailSchema.shape;
    expect("totalPaise" in opShape).toBe(false);
    expect("pricing" in m.bookingOperationalAcceptedSchema.shape).toBe(false);
    expect("paymentTermsText" in m.bookingOperationalAcceptedSchema.shape).toBe(false);
    expect("totalPaise" in m.bookingOperationalSummarySchema.shape).toBe(false);
    expect("totalPaise" in m.bookingCommercialSummarySchema.shape).toBe(true);
  });

  it("an OPERATIONAL view with a commercial field does not parse (strict)", async () => {
    const m = await import("./bookings.js");
    const summary = {
      audience: "OPERATIONAL",
      id: QID,
      number: "B-2026-0001",
      status: "CONFIRMED",
      customerId: QID,
      customerName: "A",
      enquiryId: QID,
      quotationId: QID,
      quotationNumber: "Q-2026-0001",
      versionNo: 1,
      travelStart: null,
      travelEnd: null,
      travellers: { adults: 2, children: 0, infants: 0 },
      paymentStatus: { status: "UNPAID", overdue: false },
      createdAt: "2026-12-09T10:00:00.000Z",
      updatedAt: "2026-12-09T10:00:00.000Z",
    };
    expect(m.bookingSummarySchema.safeParse(summary).success).toBe(true);
    expect(m.bookingSummarySchema.safeParse({ ...summary, totalPaise: "100" }).success).toBe(false);
    expect(m.bookingSummarySchema.safeParse({ ...summary, audience: "COMMERCIAL" }).success).toBe(
      false,
    );
  });

  it("the commercial key pattern names every field the OPERATIONAL view drops", async () => {
    const { BOOKING_COMMERCIAL_KEY } = await import("./bookings.js");
    for (const k of ["totalPaise", "pricing", "paymentTermsText", "grandTotalPaise", "taxSummary"])
      expect(BOOKING_COMMERCIAL_KEY.test(k)).toBe(true);
    // `total` is the list's page count, not money.
    for (const k of [
      "travellers",
      "arrivalDetails",
      "operationalNotes",
      "days",
      "inclusions",
      "total",
    ])
      expect(BOOKING_COMMERCIAL_KEY.test(k)).toBe(false);
  });
});
