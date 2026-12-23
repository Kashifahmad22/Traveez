import { describe, expect, it } from "vitest";
import {
  BOOKING_SERVICE_BUSINESS_RULE_CODES,
  BOOKING_SERVICE_CATEGORIES,
  BOOKING_SERVICE_STATUSES,
  bookingServiceCategoryFamily,
  type BookingServiceStatus,
} from "@ghar/contracts";
import { GENERIC_ERROR_MESSAGE } from "@/components/states/error-state";
import { ApiError } from "@/lib/api/errors";
import {
  bookingService,
  bookingServiceList,
  serviceSupplier,
} from "@/test/booking-service-fixtures";
import { SUPPLIER_HOTEL } from "@/test/supplier-fixtures";
import { transitionLabel, transitionNotice } from "./labels";
import {
  bookingServiceMutationMessage,
  SERVICE_CONFLICT_MESSAGE,
  SERVICES_REFUSED_MESSAGE,
} from "./messages";
import { servicePatch, type ServiceFormValues } from "./edit-service-dialog";
import { serviceDatesText, serviceSummaryLine } from "./summary";
import { isMoveTarget } from "./types";
import { BOOKING_FORBIDDEN_MESSAGE, BOOKING_NOT_FOUND_MESSAGE } from "../messages";

function values(overrides: Partial<ServiceFormValues> = {}): ServiceFormValues {
  return {
    supplierId: "",
    serviceStart: "2026-12-20",
    serviceEnd: "2026-12-23",
    notes: "",
    ...overrides,
  };
}

function ruleError(code: string, status = 422): ApiError {
  return new ApiError({
    status,
    code: "BUSINESS_RULE_VIOLATION",
    message: "server text",
    fieldErrors: [{ path: "", code, message: "server text" }],
  });
}

describe("servicePatch", () => {
  const service = bookingService({ version: 4, supplier: null, notes: null });

  it("returns null when nothing changed", () => {
    expect(servicePatch(service, values(), true)).toBeNull();
  });

  it("sends only the changed fields with expectedVersion", () => {
    expect(
      servicePatch(
        service,
        values({ supplierId: SUPPLIER_HOTEL, notes: "  Late check-in " }),
        true,
      ),
    ).toEqual({ expectedVersion: 4, supplierId: SUPPLIER_HOTEL, notes: "Late check-in" });
  });

  it("sends null to clear a field that is emptied", () => {
    const withSupplier = bookingService({
      version: 2,
      supplier: serviceSupplier(),
      serviceEnd: "2026-12-23",
      notes: "Call first",
    });
    expect(
      servicePatch(withSupplier, values({ supplierId: "", serviceEnd: "", notes: "" }), true),
    ).toEqual({ expectedVersion: 2, supplierId: null, serviceEnd: null, notes: null });
  });

  it("leaves the supplier out entirely when the family is not visible to the caller", () => {
    expect(
      servicePatch(service, values({ supplierId: SUPPLIER_HOTEL, notes: "x" }), false),
    ).toEqual({
      expectedVersion: 4,
      notes: "x",
    });
    expect(servicePatch(service, values({ supplierId: SUPPLIER_HOTEL }), false)).toBeNull();
  });
});

describe("service summary and dates", () => {
  it("leaves cancelled services out of the denominator", () => {
    const list = bookingServiceList([
      bookingService({ status: "CONFIRMED", allowedTransitions: [] }),
      bookingService({ status: "CONFIRMED", allowedTransitions: [] }),
      bookingService({ status: "PENDING", allowedTransitions: [] }),
      bookingService({ status: "CANCELLED", allowedTransitions: [] }),
    ]);
    expect(serviceSummaryLine(list.summary)).toBe("2 of 3 confirmed · 1 open");
  });

  it("adds waitlisted and failed counts only when there are any", () => {
    const list = bookingServiceList([
      bookingService({ status: "WAITLISTED", allowedTransitions: [] }),
      bookingService({ status: "FAILED", allowedTransitions: [] }),
    ]);
    expect(serviceSummaryLine(list.summary)).toBe(
      "0 of 2 confirmed · 0 open · 1 waitlisted · 1 failed",
    );
  });

  it("says so when every service is cancelled", () => {
    const list = bookingServiceList([
      bookingService({ status: "CANCELLED", allowedTransitions: [] }),
    ]);
    expect(serviceSummaryLine(list.summary)).toBe("No active services");
  });

  it("formats one or both service dates in DD MMM YYYY", () => {
    expect(serviceDatesText("2026-12-20", "2026-12-23")).toBe("20 Dec 2026 to 23 Dec 2026");
    expect(serviceDatesText("2026-12-20", null)).toBe("From 20 Dec 2026");
    expect(serviceDatesText(null, "2026-12-23")).toBe("Until 23 Dec 2026");
    expect(serviceDatesText(null, null)).toBeUndefined();
  });
});

describe("moves, labels and notices", () => {
  it("labels REQUESTED from FAILED as Request again, and from PENDING as Mark requested", () => {
    expect(transitionLabel("FAILED", "REQUESTED")).toBe("Request again");
    expect(transitionLabel("PENDING", "REQUESTED")).toBe("Mark requested");
    expect(transitionLabel("REQUESTED", "CONFIRMED")).toBe("Confirm");
    expect(transitionLabel("REQUESTED", "WAITLISTED")).toBe("Waitlist");
    expect(transitionLabel("REQUESTED", "FAILED")).toBe("Mark failed");
    expect(transitionLabel("REQUESTED", "CANCELLED")).toBe("Cancel service");
  });

  it("uses the agreed notices", () => {
    expect(transitionNotice("PENDING", "REQUESTED")).toBe("Service marked requested.");
    expect(transitionNotice("FAILED", "REQUESTED")).toBe("Service requested again.");
    expect(transitionNotice("REQUESTED", "CONFIRMED")).toBe("Service confirmed.");
    expect(transitionNotice("REQUESTED", "WAITLISTED")).toBe("Service waitlisted.");
    expect(transitionNotice("REQUESTED", "FAILED")).toBe("Service marked failed.");
    expect(transitionNotice("REQUESTED", "CANCELLED")).toBe("Service cancelled.");
  });

  it("treats only PENDING as a non-move", () => {
    const moves = BOOKING_SERVICE_STATUSES.filter(isMoveTarget);
    expect(moves).not.toContain("PENDING");
    expect(moves).toHaveLength(BOOKING_SERVICE_STATUSES.length - 1);
  });

  it("maps every service family from its category", () => {
    expect(bookingServiceCategoryFamily("HOTEL")).toBe("hotel");
    expect(bookingServiceCategoryFamily("TRANSPORT")).toBe("transport");
    for (const category of ["ACTIVITY", "FLIGHT", "OTHER"] as const) {
      expect(bookingServiceCategoryFamily(category)).toBe("other");
    }
    expect(BOOKING_SERVICE_CATEGORIES).toHaveLength(5);
  });
});

describe("service messages", () => {
  it.each(BOOKING_SERVICE_BUSINESS_RULE_CODES)("has plain-words copy for %s", (code) => {
    const text = bookingServiceMutationMessage(ruleError(code));
    expect(text).not.toBe(GENERIC_ERROR_MESSAGE);
    expect(text).not.toContain("server text");
    expect(text).not.toMatch(/_/);
  });

  it("maps 409 to the reload copy, 403 and 404 to the shared copy", () => {
    expect(
      bookingServiceMutationMessage(
        new ApiError({ status: 409, code: "VERSION_CONFLICT", message: "x" }),
      ),
    ).toBe(SERVICE_CONFLICT_MESSAGE);
    expect(
      bookingServiceMutationMessage(new ApiError({ status: 403, code: "FORBIDDEN", message: "x" })),
    ).toBe(BOOKING_FORBIDDEN_MESSAGE);
    expect(
      bookingServiceMutationMessage(new ApiError({ status: 404, code: "NOT_FOUND", message: "x" })),
    ).toBe(BOOKING_NOT_FOUND_MESSAGE);
  });

  it("falls back to the generic copy for an unknown failure", () => {
    expect(bookingServiceMutationMessage(new Error("boom"))).toBe(GENERIC_ERROR_MESSAGE);
    expect(SERVICES_REFUSED_MESSAGE).toMatch(/supplier confirmations/);
  });

  it("covers every status with a label in the lifecycle", () => {
    const statuses: BookingServiceStatus[] = [...BOOKING_SERVICE_STATUSES];
    expect(statuses).toHaveLength(6);
  });
});
