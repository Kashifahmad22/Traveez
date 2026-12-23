/**
 * BOOK-002-BE pure rules of booking services (D-090): what the caller may do with a service, the status
 * counts of the list, and the line numbers a conversion gives the services of an accepted version.
 */
import { describe, expect, it } from "vitest";
import {
  serviceAffordances,
  summaryOf,
  bookingOpen,
} from "../src/booking-services/booking-service-views";
import { serviceLinesOf } from "../src/booking-services/quotation-services";

describe("serviceAffordances", () => {
  const open = { canEditOps: true, bookingStatus: "CONFIRMED" as const };

  it("offers the contract's moves from the service's state while the booking is open", () => {
    expect(serviceAffordances({ ...open, serviceStatus: "PENDING" })).toEqual({
      allowedTransitions: ["REQUESTED", "CANCELLED"],
      canEdit: true,
    });
    expect(serviceAffordances({ ...open, serviceStatus: "FAILED" })).toEqual({
      allowedTransitions: ["REQUESTED", "CANCELLED"],
      canEdit: true,
    });
    expect(serviceAffordances({ ...open, serviceStatus: "CONFIRMED" })).toEqual({
      allowedTransitions: ["CANCELLED"],
      canEdit: true,
    });
  });

  it("offers nothing without operations.edit, on a closed booking, or on a cancelled service", () => {
    const none = { allowedTransitions: [], canEdit: false };
    expect(
      serviceAffordances({
        canEditOps: false,
        bookingStatus: "CONFIRMED",
        serviceStatus: "PENDING",
      }),
    ).toEqual(none);
    for (const bookingStatus of ["COMPLETED", "CANCELLED"] as const) {
      expect(
        serviceAffordances({ canEditOps: true, bookingStatus, serviceStatus: "REQUESTED" }),
      ).toEqual(none);
    }
    expect(
      serviceAffordances({
        canEditOps: true,
        bookingStatus: "IN_PROGRESS",
        serviceStatus: "CANCELLED",
      }),
    ).toEqual(none);
  });

  it("a booking is open unless it is COMPLETED or CANCELLED", () => {
    expect(bookingOpen("PENDING_CONFIRMATION")).toBe(true);
    expect(bookingOpen("IN_PROGRESS")).toBe(true);
    expect(bookingOpen("COMPLETED")).toBe(false);
    expect(bookingOpen("CANCELLED")).toBe(false);
  });
});

describe("summaryOf", () => {
  it("counts every status; open is PENDING plus REQUESTED", () => {
    expect(
      summaryOf([
        "PENDING",
        "REQUESTED",
        "CONFIRMED",
        "WAITLISTED",
        "FAILED",
        "CANCELLED",
        "CONFIRMED",
      ]),
    ).toEqual({
      total: 7,
      open: 2,
      confirmed: 2,
      waitlisted: 1,
      failed: 1,
      cancelled: 1,
    });
    expect(summaryOf([])).toEqual({
      total: 0,
      open: 0,
      confirmed: 0,
      waitlisted: 0,
      failed: 0,
      cancelled: 0,
    });
  });
});

describe("serviceLinesOf (conversion)", () => {
  it("numbers the stored sortOrder (from 0) from 1, skips SERVICE_FEE and keeps line order", () => {
    const lines = [
      { sortOrder: 2, category: "TRANSPORT", description: "Sedan", quantity: 1 },
      { sortOrder: 0, category: "HOTEL", description: "Resort, 2 nights", quantity: 2 },
      { sortOrder: 3, category: "SERVICE_FEE", description: "Fee", quantity: 1 },
      { sortOrder: 1, category: "FLIGHT", description: "GOI-DEL", quantity: 3 },
    ];
    expect(serviceLinesOf(lines)).toEqual([
      { lineNo: 1, category: "HOTEL", description: "Resort, 2 nights", quantity: 2 },
      { lineNo: 2, category: "FLIGHT", description: "GOI-DEL", quantity: 3 },
      { lineNo: 3, category: "TRANSPORT", description: "Sedan", quantity: 1 },
    ]);
  });
});
